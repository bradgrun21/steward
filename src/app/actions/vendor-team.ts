"use server";

import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { baseUrl } from "@/lib/base-url";
import { showPhone } from "@/lib/brief-rules";
import { dayLabel, dayLink } from "@/lib/cleaning";
import { rateLimited } from "@/lib/form";
import { MAX_TECHS, newTechToken, shareWithTech, techsFor } from "@/lib/job-techs";
import { LEGAL } from "@/lib/legal";
import { notifyStaff } from "@/lib/notify";
import { sendSmsDetailed } from "@/lib/sms";
import { FOOTER, senderName } from "@/lib/sms-templates";
import { MAX_TEAM, teamLink, type TeamKind, type TeamLink } from "@/lib/vendor-team";
import { visitLink } from "@/lib/visit";

const { vendorContacts, jobTechs, workOrderEvents } = schema;

// Used by vendors from their links, with no login. Every action looks the
// vendor up again from the secret token, and only ever touches that vendor's
// own saved people.

export type TeamResult = { ok?: string; error?: string; id?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GONE: TeamResult = { error: "This link is no longer active." };
const BUSY: TeamResult = { error: "Too many attempts. Try again later." };
const tidy = (s: unknown, max: number) => (typeof s === "string" ? s : "").replace(/\s+/g, " ").trim().slice(0, max);
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
// a vendor is told about a problem with the person's phone, never about how texting is set up here
const forVendor = (reason: string | null) => (reason && /^(This person replied STOP|That number can't receive texts|Up to )/.test(reason) ? reason : "Please pass it along yourself.");

function refresh(link: TeamLink) {
  revalidatePath(`/${link.kind}/${link.token}`);
  revalidatePath(`/vendors/${link.vendor.id}`);
}

/** Adds someone to the vendor's saved people, or changes their name or number. */
export async function saveTeamMember(
  kind: TeamKind,
  token: string,
  id: string | null,
  input: { first: string; last: string; phone: string; agreed: boolean },
): Promise<TeamResult> {
  if (await rateLimited("vendor-team", 60, 60 * 60 * 1000)) return BUSY;
  const link = await teamLink(kind, token);
  if (!link) return GONE;
  const first = tidy(input?.first, 40);
  const last = tidy(input?.last, 40);
  const phone = digits(tidy(input?.phone, 40));
  if (!first || !last) return { error: "Enter their first and last name." };
  if (phone.length !== 10) return { error: "Enter a 10-digit US mobile number." };
  const db = await getDb();
  const mine = and(eq(vendorContacts.vendorId, link.vendor.id), eq(vendorContacts.orgId, link.org.id));
  const all = await db.select().from(vendorContacts).where(mine);
  const saved = all.filter((c) => c.textOkAt);
  const name = `${first} ${last}`;
  if (id) {
    const row = UUID.test(id) ? saved.find((c) => c.id === id) : undefined;
    if (!row) return { error: "That person is no longer on your list." };
    if (saved.some((c) => c.id !== id && digits(c.phone) === phone)) return { error: "Someone else on your list already has that number." };
    // a different number is a different phone: its owner has to have agreed too
    if (digits(row.phone) !== phone && !input.agreed) return { error: "Tick the box to confirm they agreed to get texts at the new number." };
    await db
      .update(vendorContacts)
      .set({ name, phone: showPhone(phone), textOkAt: digits(row.phone) !== phone ? new Date() : row.textOkAt })
      .where(eq(vendorContacts.id, row.id));
    refresh(link);
    return { ok: "Saved.", id: row.id };
  }
  // texts only go to people who agreed: the vendor confirms that for their own people
  if (!input.agreed) return { error: "Tick the box to confirm they agreed to get texts about this work." };
  if (saved.some((c) => digits(c.phone) === phone)) return { error: "That number is already on your list." };
  if (saved.length >= MAX_TEAM) return { error: `Up to ${MAX_TEAM} people. Remove someone first.` };
  // someone the office already listed for this vendor, with the same number: use that record
  const known = all.find((c) => !c.textOkAt && digits(c.phone) === phone);
  if (known) {
    await db.update(vendorContacts).set({ name, phone: showPhone(phone), textOkAt: new Date() }).where(eq(vendorContacts.id, known.id));
    refresh(link);
    return { ok: `${first} is saved.`, id: known.id };
  }
  const [row] = await db
    .insert(vendorContacts)
    .values({ orgId: link.org.id, vendorId: link.vendor.id, name, phone: showPhone(phone), textOkAt: new Date(), byVendor: true })
    .returning({ id: vendorContacts.id });
  refresh(link);
  return { ok: `${first} is saved.`, id: row.id };
}

/** Takes someone off the vendor's saved people. */
export async function removeTeamMember(kind: TeamKind, token: string, id: string): Promise<TeamResult> {
  if (await rateLimited("vendor-team", 60, 60 * 60 * 1000)) return BUSY;
  const link = await teamLink(kind, token);
  if (!link) return GONE;
  if (!UUID.test(id)) return { error: "That person is no longer on your list." };
  const db = await getDb();
  const mine = and(eq(vendorContacts.id, id), eq(vendorContacts.vendorId, link.vendor.id), eq(vendorContacts.orgId, link.org.id), isNotNull(vendorContacts.textOkAt));
  const [row] = await db.select().from(vendorContacts).where(mine);
  if (!row) return { ok: "Removed." };
  // someone the office listed stays in the office's records; they just come off the vendor's list
  if (row.byVendor) await db.delete(vendorContacts).where(eq(vendorContacts.id, row.id));
  else await db.update(vendorContacts).set({ textOkAt: null }).where(eq(vendorContacts.id, row.id));
  refresh(link);
  return { ok: "Removed." };
}

/** Texts this link to the people the vendor ticked. */
export async function sendToTeam(kind: TeamKind, token: string, ids: string[]): Promise<TeamResult> {
  if (await rateLimited("vendor-team-send", 20, 60 * 60 * 1000)) return BUSY;
  const link = await teamLink(kind, token);
  if (!link) return GONE;
  const want = Array.isArray(ids) ? [...new Set(ids.filter((i) => typeof i === "string" && UUID.test(i)))].slice(0, MAX_TEAM) : [];
  if (!want.length) return { error: "Tick who should get it." };
  const db = await getDb();
  const people = (
    await db
      .select()
      .from(vendorContacts)
      .where(and(inArray(vendorContacts.id, want), eq(vendorContacts.vendorId, link.vendor.id), eq(vendorContacts.orgId, link.org.id), isNotNull(vendorContacts.textOkAt)))
  ).filter((p) => digits(p.phone).length === 10);
  if (!people.length) return { error: "Tick who should get it." };
  const { org, vendor } = link;
  const base = await baseUrl();
  const sent: string[] = [];
  const failed: string[] = [];
  const had: string[] = [];
  let reason: string | null = null;

  if (link.wo) {
    // a job: each person gets their own link, which can add pictures but can't reschedule or close the job
    const wo = link.wo;
    const have = await techsFor(wo.id);
    let room = MAX_TECHS - have.length;
    for (const p of people) {
      const phone = `1${digits(p.phone)}`;
      if (have.some((t) => t.phone === phone)) {
        had.push(p.name);
        continue;
      }
      if (room <= 0) {
        failed.push(p.name);
        reason = `Up to ${MAX_TECHS} people per job.`;
        continue;
      }
      room--;
      const [tech] = await db.insert(jobTechs).values({ orgId: org.id, workOrderId: wo.id, vendorId: vendor.id, name: p.name, phone, token: newTechToken() }).returning();
      const r = await shareWithTech(org, wo, vendor, tech, base);
      if (r.texted) sent.push(p.name);
      else {
        // not sent, so don't leave them marked as having it
        await db.delete(jobTechs).where(eq(jobTechs.id, tech.id));
        room++;
        failed.push(p.name);
        reason = r.reason ?? reason;
      }
    }
    if (sent.length) {
      const body = `${vendor.name} sent the job details to ${sent.join(", ")}, with a request for pictures when the work is done.`;
      await db.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, type: "vendor", body });
      await notifyStaff(org.id, wo.assignedToId, `#${wo.number} technician listed by vendor`, `${body}\n\n${base}/work-orders/${wo.id}`);
    }
  } else {
    const what = link.day
      ? `${vendor.name} shared the cleaning list for ${dayLabel(link.day.day)} with you. Map and list: ${dayLink(base, token)}`
      : `${vendor.name} shared their visit list for ${org.name} with you: ${visitLink(base, token)}`;
    const body = `${senderName(org, LEGAL.brand)}: ${what} ${FOOTER}`;
    for (const p of people) {
      const r = await sendSmsDetailed(digits(p.phone), body, { orgId: org.id, vendorId: vendor.id });
      if (r.ok) sent.push(p.name);
      else {
        failed.push(p.name);
        reason = r.reason ?? reason;
      }
    }
  }
  refresh(link);
  const parts = [
    sent.length ? `Sent to ${sent.join(", ")}.` : null,
    had.length ? `${had.join(", ")} already ${had.length === 1 ? "has" : "have"} this job.` : null,
  ].filter(Boolean);
  if (failed.length) return { error: [...parts, `Could not send to ${failed.join(", ")}. ${forVendor(reason)}`].join(" ") };
  return { ok: parts.join(" ") };
}
