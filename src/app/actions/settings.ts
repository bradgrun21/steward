"use server";

import { automaticVendorSends } from "@/lib/vendor-switch";
import { EXTRAS } from "@/lib/tabs";
import bcrypt from "bcryptjs";
import { sendSms, toE164, WELCOME_SMS } from "@/lib/sms";
import { and, count, eq, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { redirect } from "next/navigation";
import { createSession, requireAdmin, requireSession, requireTab, signedIn } from "@/lib/auth";
import { tradesFor } from "@/lib/constants";
import { int, rateLimited, str, type ActionState } from "@/lib/form";
import { baseUrl } from "@/lib/base-url";
import { sendBrief } from "@/lib/brief";
import { BRIEF_HOURS, MAX_PEOPLE, parseEmails, parsePhones } from "@/lib/brief-rules";
import { ownedId } from "@/lib/queries";
import { backupOrg } from "@/lib/auto-backup";
import { runJob } from "@/lib/jobs";
import { offsiteAll, offsiteStarted } from "@/lib/offsite";

const { locations, users, organizations, assets } = schema;

export async function addLocation(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("locations");
  const name = str(fd, "name", 120);
  if (!name) return { error: "Enter a name." };
  const parentId = await ownedId(locations, org.id, str(fd, "parentId"));
  const db = await getDb();
  await db.insert(locations).values({ orgId: org.id, name, parentId });
  revalidatePath("/", "layout");
  return { ok: `Added ${name}` };
}

export async function deleteLocation(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("locations");
  const db = await getDb();
  const [{ n: rooms }] = await db
    .select({ n: count() })
    .from(locations)
    .where(and(eq(locations.parentId, id), eq(locations.orgId, org.id)));
  if (rooms > 0) return { error: "Remove the rooms inside it first." };
  const [{ n: used }] = await db
    .select({ n: count() })
    .from(assets)
    .where(and(eq(assets.locationId, id), eq(assets.orgId, org.id)));
  if (used > 0) return { error: `${used} asset${used === 1 ? " is" : "s are"} still listed here.` };
  const storage = schema.storagePlaces;
  const [place] = await db.select({ id: storage.id }).from(storage)
    .where(and(eq(storage.orgId, org.id), eq(storage.locationId, id))).limit(1);
  if (place) return { error: "This location has storage places. Resolve those before removing it." };
  const [record] = await db.select({ id: schema.inventoryEntries.id }).from(schema.inventoryEntries)
    .where(and(eq(schema.inventoryEntries.orgId, org.id), eq(schema.inventoryEntries.buildingId, id))).limit(1);
  const extra = schema.inventoryStock;
  const [stock] = await db.select({ id: extra.itemId }).from(extra)
    .where(and(eq(extra.orgId, org.id), eq(extra.buildingId, id))).limit(1);
  if (stock || record) return { error: "This building has inventory history and cannot be removed." };
  const guides = schema.facilityGuides;
  const [guide] = await db.select({ id: guides.id }).from(guides)
    .where(and(eq(guides.orgId, org.id), eq(guides.locationId, id))).limit(1);
  if (guide) return { error: "This location has retained records and cannot be removed." };
  await db.delete(locations).where(and(eq(locations.id, id), eq(locations.orgId, org.id)));
  revalidatePath("/", "layout");
  return { ok: "Removed" };
}

export async function updateOrg(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const name = str(fd, "name", 120);
  const timezone = str(fd, "timezone", 60);
  if (!name) return { error: "Enter the organization's name." };
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    return { error: "That time zone isn't recognized. Use a name like America/Phoenix." };
  }
  const db = await getDb();
  await db
    .update(organizations)
    .set({
      name,
      timezone,
      autoDispatch: automaticVendorSends ? fd.get("autoDispatch") === "on" : undefined,
      requireApproval: fd.get("requireApproval") === "on",
      defaultNte: int(fd, "defaultNte"),
      extras: EXTRAS.map((e) => e.key).filter((k) => fd.getAll("extra").includes(k)),
    })
    .where(eq(organizations.id, org.id));
  revalidatePath("/", "layout");
  return { ok: "Saved" };
}

export async function setMemberActive(id: string, active: boolean, _prev: ActionState): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  if (id === user.id) return { error: "You can't remove your own access." };
  const db = await getDb();
  const [member] = await db.select().from(users).where(and(eq(users.id, id), eq(users.orgId, org.id))).limit(1);
  if (!member) return { error: "That person isn't on this team." };
  if (member.siteAdmin) return { error: "The site administrator's access can't be removed." };
  if (!active) {
    const [{ n }] = await db
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.orgId, org.id), eq(users.role, "admin"), eq(users.active, true), ne(users.id, id)));
    if (n === 0) return { error: "At least one admin must remain." };
  }
  await db.update(users).set({ active }).where(and(eq(users.id, id), eq(users.orgId, org.id)));
  revalidatePath("/settings");
  return { ok: active ? "Access restored" : "Access removed" };
}

export async function changePassword(_prev: ActionState, fd: FormData): Promise<ActionState> {
  // clients change theirs from their own page
  const session = await signedIn();
  if (!session) redirect("/login");
  const { user, org, home } = session;
  const current = String(fd.get("current") ?? "");
  const next = String(fd.get("next") ?? "");
  if (!(await bcrypt.compare(current, user.passwordHash))) return { error: "Your current password isn't right." };
  if (next.length < 10) return { error: "Use a new password of at least 10 characters." };
  const db = await getDb();
  const [updated] = await db
    .update(users)
    .set({ passwordHash: await bcrypt.hash(next, 11), tokenVersion: sql`${users.tokenVersion} + 1` })
    .where(eq(users.id, user.id))
    .returning();
  // Every other device is signed out; this one carries on.
  await createSession(updated, home ? org.id : null);
  return { ok: "Password changed. Any other device signed in as you has been signed out." };
}

/** A person's own mobile number, and whether they agree to texts on it. */
export async function saveMyPhone(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user } = await requireSession();
  const phone = str(fd, "phone", 40) || null;
  const agreed = fd.get("smsConsent") === "on";
  if (agreed && !toE164(phone)) return { error: "Enter your US mobile number with area code, or untick the text message box." };
  const db = await getDb();
  const first = agreed && !user.smsConsentAt;
  await db
    .update(users)
    .set({ phone, smsConsentAt: agreed ? (user.smsConsentAt ?? new Date()) : null })
    .where(eq(users.id, user.id));
  if (first) await sendSms(phone, WELCOME_SMS, { orgId: user.orgId, userId: user.id });
  revalidatePath("/settings");
  return { ok: agreed ? "Saved. You can now text in work orders." : "Saved." };
}

/** Adds a trade to this organisation's list, alongside the standard ones. */
export async function addTrade(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const name = str(fd, "trade", 60).replace(/\s+/g, " ").trim();
  if (name.length < 2) return { error: "Enter the trade's name." };
  if (name.length > 40) return { error: "Keep it to 40 characters." };
  if (tradesFor(org).some((t) => t.toLowerCase() === name.toLowerCase())) return { error: `${name} is already on the list.` };
  if (org.customTrades.length >= 40) return { error: "That's the most trades one organisation can add." };
  const db = await getDb();
  await db.update(organizations).set({ customTrades: [...org.customTrades, name] }).where(eq(organizations.id, org.id));
  revalidatePath("/", "layout");
  return { ok: `Added ${name}` };
}

/** Takes an added trade off the list. Vendors and equipment that already use it keep it. */
export async function removeTrade(name: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireAdmin();
  const db = await getDb();
  await db.update(organizations).set({ customTrades: org.customTrades.filter((t) => t !== name) }).where(eq(organizations.id, org.id));
  revalidatePath("/", "layout");
  return { ok: `Removed ${name}` };
}

/** Makes the automatic copy now instead of waiting for tonight. */
export async function backupNow(_prev: ActionState): Promise<ActionState> {
  const { org } = await requireAdmin();
  try {
    await backupOrg(org);
  } catch (e) {
    console.error("Backup failed:", e);
    return { error: "The backup couldn't be made. Try again, and tell support if it keeps failing." };
  }
  revalidatePath("/settings");
  if (!offsiteStarted()) return { ok: "Backed up just now" };
  // runs on its own: a first copy of every photo can take a long while
  void runJob("offsite", offsiteAll);
  return { ok: "Backed up just now. The off-server copy is updating too." };
}

/** Saves who gets the morning brief and when. With `send`, also sends one right now as a test. */
export async function saveBrief(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const send = fd.get("send") === "1";
  const { phones, bad: badPhones } = parsePhones(str(fd, "phones", 600));
  const { emails, bad: badEmails } = parseEmails(str(fd, "emails", 1500));
  if (badPhones.length) return { error: `This isn't a 10-digit US mobile number: ${badPhones[0]}` };
  if (badEmails.length) return { error: `This isn't an email address: ${badEmails[0]}` };
  if (phones.length > MAX_PEOPLE || emails.length > MAX_PEOPLE) return { error: `Up to ${MAX_PEOPLE} numbers and ${MAX_PEOPLE} email addresses.` };
  const on = fd.get("on") === "on";
  if (on && !phones.length && !emails.length) return { error: "Add at least one mobile number or email address to send it to." };
  const hour = int(fd, "hour");
  const brief = { on, hour: BRIEF_HOURS.find((h) => h === hour) ?? 7, weekdays: fd.get("weekdays") === "on", phones, emails };
  const db = await getDb();
  await db.update(organizations).set({ brief }).where(eq(organizations.id, org.id));
  revalidatePath("/", "layout");
  if (!send) return { ok: "Saved" };
  if (!phones.length && !emails.length) return { error: "Add a mobile number or email address first." };
  if (await rateLimited(`brief:${org.id}`, 5, 60 * 60 * 1000)) return { error: "That's a lot of test briefs. Try again in an hour." };
  const r = await sendBrief({ ...org, brief }, await baseUrl());
  const sent = [r.texted ? `${r.texted} text${r.texted === 1 ? "" : "s"}` : null, r.emailed ? `${r.emailed} email${r.emailed === 1 ? "" : "s"}` : null].filter(Boolean).join(" and ");
  if (r.problems.length) return { error: `${sent ? `Sent ${sent}. ` : ""}${r.problems.join(" ")}` };
  return { ok: `Saved, and sent ${sent}.` };
}
