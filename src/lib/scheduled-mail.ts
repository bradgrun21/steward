import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { buildBrief, scheduledBriefEmail, sendBrief } from "./brief";
import { cleaningDayEmail, cleaningReviewEmail, cleaningWeekEmail, dayPlan, sendDay, sendReview, sendWeek } from "./cleaning";
import { reminderEmail, sendReminder } from "./reminders";
import { scheduledMessages, type Scheduled } from "./scheduled";
import { confirmedSend, mailVersion } from "./scheduled-outbox";
import { readEmailEdits, writeEmailEdit, type MailContent } from "./scheduled-store";

type Problem = { ok: false; error: string };
type Preview = { ok: true; to: string[]; original: MailContent; custom: MailContent | null; version: string };
const stale: Problem = { ok: false, error: "This message changed or already went out. Refresh the schedule and review it again." };
const validId = (id: unknown) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id);

async function job(orgId: string, row: Scheduled) {
  const { workOrders, vendors } = schema;
  const db = await getDb();
  const [result] = await db.select({ wo: workOrders, vendor: vendors }).from(workOrders)
    .innerJoin(vendors, and(eq(vendors.orgId, orgId), eq(vendors.id, workOrders.vendorId)))
    .where(and(eq(workOrders.orgId, orgId), eq(workOrders.id, row.key.slice(2))));
  return result;
}

async function originalEmail(org: Organization, row: Scheduled, base: string): Promise<MailContent | null> {
  if (!row.email) return null;
  switch (row.kind) {
    case "Vendor reminder": {
      const record = await job(org.id, row);
      if (!record) return null;
      const { subject, text } = await reminderEmail(org, record.wo, !!base);
      return { subject, text };
    }
    case "Morning brief": return scheduledBriefEmail(org, row.at, await buildBrief(org, row.at), base);
    case "Cleaning list": return cleaningDayEmail(org, row.day, await dayPlan(org, row.day));
    case "Week ahead": return cleaningWeekEmail(org, row.email.day);
    case "Review notice": return cleaningReviewEmail(org, row.email.day);
  }
}

async function preview(org: Organization, row: Scheduled, base: string): Promise<Preview | Problem> {
  if (!row.email) return stale;
  const original = await originalEmail(org, row, base);
  if (!original) return stale;
  const { id, to } = row.email;
  const custom = (await readEmailEdits(org.id, [id])).get(id) ?? null;
  return { ok: true, to, original, custom, version: mailVersion(id, original, custom, to) };
}

export async function getEmailPreview(org: Organization, id: string, base: string): Promise<Preview | Problem> {
  if (!validId(id)) return stale;
  const row = (await scheduledMessages(org, false)).find(m => m.email?.id === id);
  return row ? preview(org, row, base) : stale;
}

const labels = (s: string) => (s.match(/\[link \d+\]/g) ?? []).sort().join(" ");
export function emailProblem(body: MailContent, original: MailContent): string | null {
  if (!body || typeof body.subject !== "string" || typeof body.text !== "string" ||
    !body.subject.trim() || !body.text.trim()) return "Enter a subject and a message.";
  if (body.subject.length > 200 || body.text.length > 30000) return "Use up to 200 characters for the subject and 30,000 for the message.";
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(body.subject) || /\p{Cc}/u.test(body.text.replace(/\r?\n|\t/g, "")))
    return "Use a single line for the subject and plain text for the message.";
  if (labels(body.subject) || labels(body.text) !== labels(original.text))
    return "Keep each original link label exactly once in the message.";
  return null;
}

export async function editEmail(org: Organization, userId: string, id: string, base: string, version: string,
  body: MailContent | null): Promise<{ ok: true } | Problem> {
  if (!validId(id) || !validId(version)) return stale;
  const row = (await scheduledMessages(org, false)).find(m => m.email?.id === id);
  if (!row?.email) return stale;
  const current = await preview(org, row, base);
  if (!current.ok || version !== current.version) return stale;
  if (body !== null) {
    const error = emailProblem(body, current.original);
    if (error) return { ok: false, error };
    body = { subject: body.subject.trim(), text: body.text.replace(/\r\n/g, "\n") };
  }
  return await writeEmailEdit(org.id, userId, id, row.day, current.custom, body) ? { ok: true } : stale;
}

type Channel = "email" | "sms";
type SendResult = { ok: true; notice: string } | Problem;

// The browser supplies only an opaque occurrence ID and the reviewed version.
// Resolve recipients, message, approval and provider from the live organization.
export async function sendNow(org: Organization, userId: string, base: string, channel: Channel,
  id: string, expected: string | null): Promise<SendResult> {
  if (!validId(id) || (channel !== "email" && channel !== "sms") || typeof expected !== "string") return stale;
  const row = (await scheduledMessages(org, channel === "sms")).find(m => m[channel]?.id === id);
  if (!row) return stale;
  if (row.hold || row.problem) return { ok: false, error: row.hold || row.problem! };
  const to = row[channel]?.to;
  if (!to?.length) return stale;
  if (channel === "email") {
    const current = await preview(org, row, base);
    if (!current.ok || current.version !== expected) return stale;
  } else if (!row.sms || expected !== (row.sms.custom ?? row.sms.previewBody ?? row.sms.defaultBody)) return stale;
  const smsBody = channel === "sms" && row.sms
    ? row.sms.custom === null && row.sms.originalText
      ? row.sms.originalText
      : [row.sms.prefix, expected, row.sms.suffix].filter(Boolean).join(" ")
    : undefined;
  return confirmedSend.run({ channel, id, expected, to, smsBody }, async (): Promise<SendResult> => {
    let sent = 0;
    let problem: string | null | undefined;
    switch (row.kind) {
      case "Vendor reminder": {
        const record = await job(org.id, row);
        if (!record) return stale;
        sent = Number(await sendReminder(org, record.wo, record.vendor, base, userId, channel));
        break;
      }
      case "Morning brief": {
        const r = await sendBrief(org, base, row.at, row.day, channel);
        sent = r.emailed + r.texted;
        problem = r.problems[0];
        break;
      }
      case "Cleaning list": {
        const r = await sendDay(org, row.day, base, true, channel);
        sent = Number(r.emailed || r.texted);
        problem = r.problems[0];
        break;
      }
      case "Review notice":
      case "Week ahead": {
        if (!row.email || channel !== "email") return stale;
        const r = row.kind === "Review notice"
          ? await sendReview(org, row.email.day, base)
          : await sendWeek(org, base, row.email.day, true);
        sent = r.emailed ? 1 : 0;
        problem = r.problem;
        break;
      }
    }
    if (!sent) return { ok: false, error: problem || "No new send was confirmed. Refresh the schedule and check delivery before trying again." };
    if (problem) return { ok: true, notice: "Some deliveries succeeded. Review the remaining recipients before retrying." };
    return { ok: true, notice: (channel === "email" ? "Email" : "Text") + " sent. Steward won’t send it again at the scheduled time." };
  });
}
