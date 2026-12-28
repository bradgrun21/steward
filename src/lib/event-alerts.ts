import { eventsEnabled } from "./events-switch";
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { CalendarEventRow, EventPlan, Organization, User, EventTask } from "@/db/schema";
import { smsConfigured, sendSmsDetailed, toE164 } from "./sms";
import { FOOTER, senderName } from "./sms-templates";
import { LEGAL } from "./legal";
import { formatDateTime } from "./dates";
import { schedule } from "./event-plans";

const { eventMessages: m, eventPlans: p, users: u, organizations: o } = schema;
type Recipient = Pick<User, "id" | "name" | "phone" | "smsConsentAt" | "active">;
export function alertVersion(e: CalendarEventRow, staff: Recipient, org: Organization) {
  return createHash("sha256").update(JSON.stringify([e.key, e.title, e.startsAt, e.endsAt, e.location, staff.id, staff.name, toE164(staff.phone), staff.smsConsentAt, org.timezone, org.smsName])).digest("hex");
}
export function message(org: Organization, e: CalendarEventRow, code: string, question?: string) {
  return senderName(org, LEGAL.brand) + ": " + e.title.slice(0, 100) + " (" + formatDateTime(e.startsAt, org.timezone) + "). " + (question || "Facilities setup is complete.") + " Reply EV" + code + " followed by your update. " + FOOTER;
}
export function dueAlert(org: Organization, e: CalendarEventRow, plan: EventPlan, staff: Recipient, jobs: EventTask[], now: number) {
  const d = plan.details, a = d.alerts;
  if (!a || !staff.active || !staff.smsConsentAt || !toE164(staff.phone) || staff.id !== a.staff || d.contact !== staff.name || toE164(d.phone) !== toE164(staff.phone) || a.version !== alertVersion(e, staff, org)) return;
  if (!e.manual && (!org.cleaning.feed || org.cleaning.syncError || !(Date.parse(org.cleaning.syncedAt || "") > now - 2 * 3600000))) return;
  if (+e.endsAt <= now) return;
  const setup = jobs.filter(t => !t.teardown);
  if (setup.length && setup.every(t => t.done)) return a.ready ? "ready" : undefined;
  if (a.question && +e.startsAt > now && +e.startsAt - now <= 72 * 3600000) return "missing";
}

export async function deliverAlerts(db: DB, org: Organization, send = sendSmsDetailed, now = Date.now()) {
  if (!eventsEnabled) return;
  const { plans, current, tasksByPlan } = await schedule(org.id, db);
  for (const plan of plans) {
    const e = current.get(plan.key), a = plan.details.alerts;
    if (!e || !a) continue;
    const [staff] = await db.select().from(u).where(and(eq(u.orgId, org.id), eq(u.id, a.staff)));
    if (!staff) continue;
    const kind = dueAlert(org, e, plan, staff, tasksByPlan.get(plan.id) ?? [], now);
    if (!kind) continue;
    const sender = toE164(staff.phone)!;
    const body = message(org, e, a.code, kind === "missing" ? a.question : undefined);
    const claim = await db.transaction(async tx => {
      const [latest] = await tx.select().from(p).where(and(eq(p.orgId, org.id), eq(p.id, plan.id))).for("update");
      if (!latest || JSON.stringify(latest.details) !== JSON.stringify(plan.details)) return;
      const [row] = await tx.insert(m).values({ orgId: org.id, planId: plan.id, kind, source: plan.id + "-" + kind, subject: a.code, sender, body, state: "sending" }).onConflictDoNothing().returning();
      return row;
    });
    if (!claim) continue;
    const result = await send(sender, body, { orgId: org.id, userId: staff.id });
    await db.update(m).set({ state: result.ok ? "sent" : result.uncertain ? "uncertain" : "failed" }).where(and(eq(m.id, claim.id), eq(m.orgId, org.id)));
  }
}

export async function eventAlerts(): Promise<string[]> {
  if (!eventsEnabled || !smsConfigured()) return [];
  const problems: string[] = [];
  const db = await getDb();
  const orgs = await db.select().from(o).where(inArray(o.id, db.select({ id: p.orgId }).from(p).where(sql`${p.details}->'alerts' is not null`)));
  for (const org of orgs)
    await deliverAlerts(db, org).catch((e) => {
      console.error(`Event text check failed for ${org.slug}:`, (e as Error).message);
      problems.push(`${org.name}: event texts couldn't be checked (${(e as Error).message.slice(0, 120)})`);
    });
  return problems;
}

export async function receiveEventReply(db: DB, orgId: string, phone: string, body: string, sid: string | null) {
  // Keep replies to old alerts in the SMS inbox. Do not turn them into work orders.
  if (!eventsEnabled) return /^EV[A-F0-9]{8}\b/i.test(body);
  if (!sid) return false;
  const match = /^EV([A-F0-9]{8})\b[\s:,-]*([\s\S]+)$/i.exec(body);
  if (!match) return false;
  const rows = await db.select().from(m).where(and(eq(m.orgId, orgId), eq(m.sender, phone), eq(m.subject, match[1].toUpperCase()), inArray(m.kind, ["ready", "missing"]), inArray(m.state, ["sending", "sent", "uncertain"])));
  if (!rows.length || new Set(rows.map(r => r.planId)).size !== 1) return false;
  await db.insert(m).values({ orgId, planId: rows[0].planId, source: "sms-" + sid, kind: "reply", sender: phone, subject: "Staff update", body: match[2].slice(0, 4000) }).onConflictDoNothing();
  return true;
}
