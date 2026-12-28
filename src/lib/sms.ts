import crypto from "node:crypto";
import { and, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { LEGAL } from "./legal";
import { FOOTER, senderName, templateText, type SmsOrg } from "./sms-templates";

// Texts go out through Twilio when TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
// TWILIO_PHONE_NUMBER are set. Without them nothing is sent and the app still
// works. Only people who agreed to texts are ever messaged: every caller
// checks the consent date before calling sendSms.

const { vendors, users, smsSignups, smsMessages, vendorContacts } = schema;

/** Where a text belongs, so it shows in the right conversation on the Messages screen. */
export type SmsLog = { orgId: string; vendorId?: string | null; userId?: string | null; workOrderId?: string | null; sentById?: string | null };

export function smsConfigured(): boolean {
  return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER);
}

/** A US number as +1XXXXXXXXXX, or null when it isn't one. */
export function toE164(phone: string | null | undefined): string | null {
  let d = (phone ?? "").replace(/\D/g, "");
  if (d.length === 10) d = `1${d}`;
  return d.length === 11 && d.startsWith("1") ? `+${d}` : null;
}

/** The one text sent when someone agrees. The wording is registered with the carriers; don't change it. */
export const WELCOME_SMS = `${LEGAL.brand}: You're signed up for maintenance and work order texts. Msg frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help.`;

/** Automatic texts to vendors: the organisation's name, its wording, then how to stop. */
function vendorSms(org: SmsOrg, key: "dispatch" | "reminder", values: Record<string, string | null>): string {
  return `${senderName(org, LEGAL.brand)}: ${templateText(org, key, values)} ${FOOTER}`;
}

export function dispatchSms(org: SmsOrg, place: string, link: string | null): string {
  return vendorSms(org, "dispatch", { place, link });
}

export function reminderSms(org: SmsOrg, number: number, when: string | null, link: string | null): string {
  return vendorSms(org, "reminder", { number: String(number), when: when ? `is scheduled for ${when}` : "is coming up", link });
}

/** Why the texting service refused a text, in words a person can act on. */
export function refusalReason(status: number, code: number | undefined, message: string | undefined): string {
  if (status === 401 || code === 20003)
    return "Twilio rejected the sign-in. Check TWILIO_ACCOUNT_SID (starts with AC) and TWILIO_AUTH_TOKEN in Render. An API key (starts with SK) won't work here.";
  if (status === 404 || code === 20404) return "Twilio doesn't recognise the account. Check TWILIO_ACCOUNT_SID in Render: it starts with AC.";
  if (code === 21606 || code === 21659 || code === 21603 || code === 21212 || code === 21660)
    return "Twilio says the sending number isn't one of yours. Check TWILIO_PHONE_NUMBER in Render.";
  if (code === 21610) return "This person replied STOP, so they can't be texted until they text START.";
  if (code === 21211 || code === 21614 || code === 21217) return "That number can't receive texts. Check it is a mobile number.";
  if (code === 21608) return "The Twilio account is still a trial, which can only text verified numbers.";
  if (code === 21408) return "Twilio isn't allowed to text that region.";
  if (code === 30034 || code === 30032 || code === 21266) return "The carriers are blocking this until the Twilio campaign is approved.";
  if (code === 20429 || status === 429) return "Too many texts at once. Try again in a minute.";
  return `Twilio refused it${code ? ` (error ${code})` : ""}${message ? `: ${message.slice(0, 160)}` : "."}`;
}

export type SmsResult = { ok: boolean; reason: string | null; uncertain?: boolean };

/** Sends one text and says why if it couldn't. `body` must already be complete (see smsBody). Never throws. */
export async function sendSmsDetailed(to: string | null | undefined, body: string, log?: SmsLog): Promise<SmsResult> {
  if (!smsConfigured()) return { ok: false, reason: "Texting isn't switched on yet." };
  const number = toE164(to);
  if (!number) return { ok: false, reason: "That isn't a US mobile number." };
  const result = await deliver(number, body);
  if (log) await logSms({ ...log, direction: "out", phone: number.slice(1), body, failed: !result.ok, error: result.reason });
  return result;
}

/** Sends one text. Returns whether the texting service accepted it. */
export async function sendSms(to: string | null | undefined, body: string, log?: SmsLog): Promise<boolean> {
  return (await sendSmsDetailed(to, body, log)).ok;
}

export async function logSms(
  m: SmsLog & { direction: "in" | "out"; phone: string; body: string; failed?: boolean; error?: string | null; photos?: string[]; providerId?: string | null; handled?: boolean },
) {
  const db = await getDb();
  try {
    const { handled, ...row } = m;
    // nothing for a person to read: we sent it, or it was dealt with automatically
    await db.insert(smsMessages).values({ ...row, readAt: m.direction === "out" || handled ? new Date() : null });
  } catch (e) {
    console.error("Could not record a text", e);
  }
}

async function deliver(number: string, body: string): Promise<SmsResult> {
  const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
  const token = process.env.TWILIO_AUTH_TOKEN!.trim();
  // the sending number works however it was typed: +1956..., (956) ..., 956...
  const from = toE164(process.env.TWILIO_PHONE_NUMBER) ?? process.env.TWILIO_PHONE_NUMBER!.trim();
  const api = (process.env.TWILIO_API_BASE || "https://api.twilio.com").replace(/\/$/, "");
  try {
    const res = await fetch(`${api}/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: number, From: from, Body: body }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return { ok: true, reason: null };
    const err = (await res.json().catch(() => null)) as { code?: number; message?: string } | null;
    console.error("Text failed", res.status, err?.code, err?.message);
    // 21610: this person replied STOP. Forget their consent so we stop trying.
    if (err?.code === 21610) await recordOptOut(number);
    return { ok: false, uncertain: res.status >= 500 || res.status === 408, reason: refusalReason(res.status, err?.code, err?.message) };
  } catch (e) {
    console.error("Text failed", e);
    return { ok: false, uncertain: true, reason: "Steward couldn't confirm the text with Twilio. Check delivery before trying again." };
  }
}

/** Someone texted STOP: clear their consent everywhere this number appears. Returns how many records changed. */
export async function recordOptOut(phone: string): Promise<number> {
  const number = toE164(phone);
  if (!number) return 0;
  const db = await getDb();
  let changed = 0;
  const vs = await db.select({ id: vendors.id, phone: vendors.phone }).from(vendors).where(isNotNull(vendors.smsConsentAt));
  for (const v of vs.filter((v) => toE164(v.phone) === number)) {
    await db.update(vendors).set({ smsConsentAt: null }).where(eq(vendors.id, v.id));
    changed++;
  }
  const us = await db.select({ id: users.id, phone: users.phone }).from(users).where(isNotNull(users.smsConsentAt));
  for (const u of us.filter((u) => toE164(u.phone) === number)) {
    await db.update(users).set({ smsConsentAt: null }).where(eq(users.id, u.id));
    changed++;
  }
  // people a vendor added to their team from one of their links
  const cs = await db.select({ id: vendorContacts.id, phone: vendorContacts.phone }).from(vendorContacts).where(isNotNull(vendorContacts.textOkAt));
  for (const c of cs.filter((c) => toE164(c.phone) === number)) {
    await db.update(vendorContacts).set({ textOkAt: null }).where(eq(vendorContacts.id, c.id));
    changed++;
  }
  const w=schema.workOrders;
  // Public requesters may have entered a formatted phone number. Honor STOP
  // for every matching request, even when the Events integration is paused.
  const requests = await db.select({ id: w.id, phone: w.reporterContact }).from(w)
    .where(and(isNotNull(w.reporterContact), eq(w.reporterSmsConsent, true)));
  for (const row of requests.filter(r => toE164(r.phone) === number)) {
    const revoked = await db.update(w).set({ reporterSmsConsent: false })
      .where(and(eq(w.id, row.id), eq(w.reporterContact, row.phone!), eq(w.reporterSmsConsent, true)))
      .returning({ id: w.id });
    changed += revoked.length;
  }
  const gone = await db.delete(smsSignups).where(and(eq(smsSignups.phone, number.slice(1)))).returning({ id: smsSignups.id });
  return changed + gone.length;
}

/**
 * Checks that an incoming request really came from Twilio: it signs the full
 * address plus the sorted form fields with the auth token.
 */
export function validTwilioSignature(url: string, params: Record<string, string>, signature: string | null): boolean {
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!token || !signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = crypto.createHmac("sha1", token).update(data).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
