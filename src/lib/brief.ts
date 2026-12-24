import { deliverMail, deliverText, emailSlot, type EmailSlot } from "./scheduled-outbox";
import { scheduledBody } from "./scheduled-delivery";
import { briefText } from "./scheduled-sms";
import { and, asc, count, eq, inArray, isNull, lte, max } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { briefDue, briefEmail, briefSms, localNow, type BriefSection, type BriefSettings } from "./brief-rules";
import { ACTIVE_STATUSES } from "./constants";
import { addDays, daysBetween, formatDate } from "./dates";
import { LEGAL } from "./legal";
import { sendEmail } from "./notify";
import { sendSmsDetailed } from "./sms";
import { FOOTER, senderName } from "./sms-templates";

const { organizations, workOrders, workOrderEvents, vendors, pmTasks, suggestions, billDrafts, smsMessages } = schema;

const QUIET_DAYS = 14; // no note, status change or vendor reply for this long
const NO_ANSWER_DAYS = 2; // sent to a vendor who hasn't accepted or declined

const time = (s: string) => {
  const t = s.split("T")[1];
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return ` at ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/** Everything in today's brief, straight from the records. */
export async function buildBrief(org: Organization, now = new Date()): Promise<BriefSection[]> {
  const db = await getDb();
  const local = localNow(org.timezone, now);
  const today = local.date;
  const active = and(eq(workOrders.orgId, org.id), inArray(workOrders.status, ACTIVE_STATUSES));

  const [jobs, lastEvents, tasks, [{ noticed }], [{ drafts }], [{ unread }]] = await Promise.all([
    db
      .select({ wo: workOrders, vendor: vendors.name })
      .from(workOrders)
      .leftJoin(vendors, and(eq(vendors.id, workOrders.vendorId), eq(vendors.orgId, org.id)))
      .where(active)
      .orderBy(asc(workOrders.number))
      .limit(2000),
    db
      .select({ id: workOrderEvents.workOrderId, at: max(workOrderEvents.createdAt) })
      .from(workOrderEvents)
      .innerJoin(workOrders, eq(workOrders.id, workOrderEvents.workOrderId))
      .where(active)
      .groupBy(workOrderEvents.workOrderId),
    db
      .select()
      .from(pmTasks)
      .where(and(eq(pmTasks.orgId, org.id), eq(pmTasks.active, true), lte(pmTasks.nextDueDate, addDays(today, 30))))
      .orderBy(asc(pmTasks.nextDueDate)),
    db
      .select({ noticed: count() })
      .from(suggestions)
      .innerJoin(workOrders, eq(workOrders.id, suggestions.workOrderId))
      .where(and(eq(suggestions.orgId, org.id), eq(suggestions.status, "open"))),
    db.select({ drafts: count() }).from(billDrafts).where(eq(billDrafts.orgId, org.id)),
    db.select({ unread: count() }).from(smsMessages).where(and(eq(smsMessages.orgId, org.id), eq(smsMessages.direction, "in"), isNull(smsMessages.readAt))),
  ]);
  const name = (w: { number: number; title: string }) => `#${w.number} ${w.title}`;
  const href = (w: { id: string }) => `/work-orders/${w.id}`;

  const todayItems = jobs
    .filter(({ wo }) => wo.scheduledFor?.startsWith(today) || (!wo.scheduledFor && wo.dueDate === today))
    .map(({ wo, vendor }) => ({
      text: wo.scheduledFor ? `${name(wo)}: ${vendor ?? "visit"}${time(wo.scheduledFor)}` : `${name(wo)}: due today`,
      href: href(wo),
    }));

  const waiting = [
    ...jobs.filter(({ wo }) => wo.approvalStatus === "pending").map(({ wo }) => ({ text: `${name(wo)}: needs your approval`, href: href(wo) })),
    ...jobs
      .filter(({ wo }) => wo.vendorStatus === "completed")
      .map(({ wo, vendor }) => ({ text: `${name(wo)}: ${vendor ?? "the vendor"} says it's finished, check and close`, href: href(wo) })),
    ...(noticed ? [{ text: `${noticed} thing${noticed === 1 ? "" : "s"} Steward noticed, waiting for a yes or no`, href: "/needs-you" }] : []),
    ...(drafts ? [{ text: `${drafts} uploaded invoice${drafts === 1 ? "" : "s"} to go through`, href: "/invoices/upload" }] : []),
    ...(unread ? [{ text: `${unread} unread text${unread === 1 ? "" : "s"}`, href: "/messages" }] : []),
  ];

  const last = new Map(lastEvents.map((e) => [e.id, e.at]));
  const days = (d: Date) => Math.floor((now.getTime() - d.getTime()) / 86400000);
  const stuck = jobs.flatMap(({ wo, vendor }) => {
    // one line per job: the most useful reason it needs a nudge
    if (wo.approvalStatus === "pending" || wo.vendorStatus === "completed") return [];
    if (wo.vendorStatus === "sent" && wo.dispatchedAt && days(wo.dispatchedAt) >= NO_ANSWER_DAYS)
      return [{ text: `${name(wo)}: ${vendor ?? "the vendor"} hasn't answered in ${days(wo.dispatchedAt)} days`, href: href(wo) }];
    if (wo.dueDate && wo.dueDate < today) {
      const n = daysBetween(wo.dueDate, today);
      return [{ text: `${name(wo)}: ${n} day${n === 1 ? "" : "s"} overdue`, href: href(wo) }];
    }
    const quiet = days(last.get(wo.id) ?? wo.createdAt);
    if (wo.status !== "on_hold" && quiet >= QUIET_DAYS) return [{ text: `${name(wo)}: nothing has happened for ${quiet} days`, href: href(wo) }];
    return [];
  });

  // Mondays start the week with the longer view
  const ahead = local.monday
    ? tasks
        .filter((t) => t.nextDueDate > addDays(today, 7))
        .map((t) => ({ text: `${t.title}: ${t.compliance ? "inspection " : ""}due ${formatDate(t.nextDueDate)}`, href: `/maintenance/${t.id}` }))
    : [];
  const recurring = tasks.filter((t) => t.nextDueDate <= addDays(today, 7)).map((t) => ({
    text:
      t.nextDueDate < today
        ? `${t.title}: ${t.compliance ? "inspection " : ""}overdue since ${formatDate(t.nextDueDate)}`
        : `${t.title}: ${t.compliance ? "inspection " : ""}due ${t.nextDueDate === today ? "today" : formatDate(t.nextDueDate)}`,
    href: `/maintenance/${t.id}`,
  }));

  return [
    { key: "today", title: "On today", short: "on today", items: todayItems },
    { key: "waiting", title: "Waiting on you", short: "waiting on you", items: waiting },
    { key: "stuck", title: "Stuck or gone quiet", short: "stuck", items: stuck },
    { key: "recurring", title: "Recurring work and inspections due", short: "recurring due", items: recurring },
    ...(local.monday ? [{ key: "ahead" as const, title: "Coming up in the next 30 days", short: "coming up this month", items: ahead }] : []),
  ];
}

export type BriefResult = { texted: number; emailed: number; problems: string[] };

export function briefSlot(org: Organization, day: string): EmailSlot {
  return emailSlot(org.id, "brief", day, org.brief?.emails ?? []);
}

export function scheduledBriefEmail(org: Organization, now: Date, sections: BriefSection[], base: string) {
  const dateLabel = now.toLocaleDateString("en-US", { timeZone: org.timezone, weekday: "long", month: "long", day: "numeric" });
  const mail = briefEmail(org.name, dateLabel, sections, base);
  // Item URLs are ordinary signed-in pages. Only the final link is required
  // for a custom message, even when the live item count changes later.
  if (base) mail.text = mail.text.slice(0, -(`${base}/brief`).length) + "[link 1]";
  return mail;
}

/** Scheduled sends share their delivery keys with Send now. Settings tests remain independent. */
export async function sendBrief(org: Organization, base: string, now = new Date(), scheduledDay?: string, only?: "email" | "sms"): Promise<BriefResult> {
  const s: BriefSettings = org.brief ?? {};
  const sections = await buildBrief(org, now);
  const out: BriefResult = { texted: 0, emailed: 0, problems: [] };
  if (only !== "email" && s.phones?.length) {
    const link = base ? `${base}/brief` : null;
    const original = briefSms(senderName(org, LEGAL.brand), sections, link, FOOTER);
    const template = scheduledDay ? briefText(org, scheduledDay) : null;
    const sms = template ? await scheduledBody(org.id, template, link, original) : original;
    for (const phone of s.phones) {
      const r = scheduledDay && template
        ? await deliverText(org.id, scheduledDay, template.id, phone, sms, undefined, link)
        : await sendSmsDetailed(phone, sms);
      if (r.ok) out.texted++;
      else if (r.reason) out.problems.push(`Text to ${phone}: ${r.reason}`);
    }
  }
  if (only !== "sms" && s.emails?.length) {
    if (scheduledDay) {
      const result = await deliverMail(org.id, briefSlot(org, scheduledDay), scheduledBriefEmail(org, now, sections, base), [`${base}/brief`]);
      out.emailed = result.emailed;
      out.problems.push(...result.problems);
    } else {
      const dateLabel = now.toLocaleDateString("en-US", { timeZone: org.timezone, weekday: "long", month: "long", day: "numeric" });
      const mail = briefEmail(org.name, dateLabel, sections, base);
      for (const to of s.emails) {
        if (await sendEmail({ to, ...mail })) out.emailed++;
        else out.problems.push(`Email to ${to} didn't go out. Check that email is set up.`);
      }
    }
  }
  return out;
}

/** Sends the brief for every organisation whose time has come today. Safe to call often. Returns what went wrong. */
export async function briefsIfDue(base: string): Promise<string[]> {
  const db = await getDb();
  const problems: string[] = [];
  const orgs = await db.select().from(organizations);
  for (const org of orgs) {
    try {
      const clock = new Date();
      const now = localNow(org.timezone, clock);
      if (!briefDue(org.brief ?? {}, org.briefSentOn, now)) continue;
      // mark it first: a brief that fails halfway must not be sent again every hour
      await db.update(organizations).set({ briefSentOn: now.date }).where(eq(organizations.id, org.id));
      const r = await sendBrief(org, base, clock, now.date);
      if (r.problems.length) console.error(`Morning brief for ${org.slug}:`, r.problems.join(" | "));
      problems.push(...r.problems.map((p) => `${org.name}: ${p}`));
    } catch (e) {
      console.error(`Morning brief failed for ${org.slug}:`, e);
      problems.push(`${org.name}: ${(e as Error).message}`);
    }
  }
  return problems;
}
