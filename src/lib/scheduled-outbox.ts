import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { sendEmailStatus } from "./notify";
import { sendSmsDetailed, toE164, type SmsLog, type SmsResult } from "./sms";
import { claimDelivery, finishDelivery, readEmailEdits, type MailContent } from "./scheduled-store";

function digest(...values: unknown[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

export type EmailSlot = { id: string; day: string; to: string[]; occurrence: string };
export function emailSlot(orgId: string, kind: "reminder" | "brief" | "day" | "week" | "review",
  day: string, addresses: string[], source?: unknown): EmailSlot {
  const to = [...new Set(addresses.map(a => a.trim().toLowerCase()).filter(Boolean))].sort();
  // An edit belongs to the entire recipient list. A delivery belongs to one
  // person, even when someone else is added after an early or partial send.
  const occurrence = digest(orgId, "email", kind, day, source);
  return { id: digest(occurrence, to), day, to, occurrence };
}

export function emailKey(slot: EmailSlot, address: string) {
  return digest(slot.occurrence, address);
}

export function textKey(day: string, id: string, phone: string, brief = false) {
  return digest("sms", brief ? day : id, toE164(phone) ?? phone);
}

export function fillLinks(mail: MailContent, links: string[]): MailContent {
  return {
    subject: mail.subject,
    text: mail.text.replace(/\[link (\d+)\]/g, (label, index) => links[Number(index) - 1] ?? label),
  };
}

export function mailVersion(id: string, original: MailContent, custom: MailContent | null, to: string[]) {
  return digest(id, original.subject, original.text, custom?.subject, custom?.text, to);
}

// Scope the user's confirmation to this request. A background tick has no
// confirmation context and still competes for the same atomic delivery keys.
type Confirmation = { channel: "email" | "sms"; id: string; to: string[]; expected: string; smsBody?: string };
export const confirmedSend = new AsyncLocalStorage<Confirmation>();
const changed = "This message changed. Refresh the schedule and review it again.";
const uncertain = "Delivery could not be confirmed. Check the provider before sending another copy.";

export async function deliverMail(orgId: string, slot: EmailSlot, original: MailContent, links: string[]) {
  const result = { emailed: 0, problems: [] as string[] };
  const custom = (await readEmailEdits(orgId, [slot.id])).get(slot.id) ?? null;
  const confirmation = confirmedSend.getStore();
  if (confirmation && (confirmation.channel !== "email" || confirmation.id !== slot.id ||
      confirmation.expected !== mailVersion(slot.id, original, custom, confirmation.to))) {
    return { emailed: 0, problems: [changed] };
  }
  const mail = fillLinks(custom ?? original, links);
  for (const to of slot.to) {
    if (confirmation && !confirmation.to.includes(to)) continue;
    const key = emailKey(slot, to);
    if (!await claimDelivery(orgId, key, slot.day)) continue;
    const status = await sendEmailStatus({ ...mail, to });
    await finishDelivery(orgId, key, status);
    if (status === "sent") result.emailed++;
    else result.problems.push(status === "uncertain" ? uncertain : "Email was refused. Check the recipient and Resend settings.");
  }
  return result;
}

export async function deliverText(orgId: string, day: string, id: string, phone: string, body: string, log?: SmsLog, link?: string | null): Promise<SmsResult> {
  const confirmation = confirmedSend.getStore();
  if (confirmation) {
    if (!confirmation.to.includes(phone)) return { ok: false, reason: null };
    const reviewed = confirmation.smsBody?.replaceAll("[link]", () => link ?? "");
    if (confirmation.channel !== "sms" || confirmation.id !== id || body !== reviewed)
      return { ok: false, reason: changed };
  }
  // Only morning briefs have a recipient list instead of a vendor log.
  const key = textKey(day, id, phone, !log);
  if (!await claimDelivery(orgId, key, day)) return { ok: false, reason: null };
  const result = await sendSmsDetailed(phone, body, log);
  await finishDelivery(orgId, key, result.ok ? "sent" : result.uncertain ? "uncertain" : "failed");
  return result.uncertain ? { ...result, reason: uncertain } : result;
}
