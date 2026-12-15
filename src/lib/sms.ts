import crypto from "node:crypto";
import { and, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { LEGAL } from "./legal";

// Texts go out through Twilio when TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
// TWILIO_PHONE_NUMBER are set. Without them nothing is sent and the app still
// works. Only people who agreed to texts are ever messaged: every caller
// checks the consent date before calling sendSms.

const { vendors, users, smsSignups, smsMessages } = schema;

/** Where a text belongs, so it shows in the right conversation on the Messages screen. */
export type SmsLog = { orgId: string; vendorId?: string | null; userId?: string | null; workOrderId?: string | null; sentById?: string | null };

const FOOTER = "Reply STOP to opt out, HELP for help.";

export function smsConfigured(): boolean {
  return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER);
}

/** A US number as +1XXXXXXXXXX, or null when it isn't one. */
export function toE164(phone: string | null | undefined): string | null {
  let d = (phone ?? "").replace(/\D/g, "");
  if (d.length === 10) d = `1${d}`;
  return d.length === 11 && d.startsWith("1") ? `+${d}` : null;
}

/** Every text names the sender first and ends with how to stop. */
export function smsBody(text: string): string {
  return `${LEGAL.brand}: ${text} ${FOOTER}`;
}

/** The one text sent when someone agrees. The wording is registered with the carriers; don't change it. */
export const WELCOME_SMS = `${LEGAL.brand}: You're signed up for maintenance and work order texts. Msg frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help.`;

export function dispatchSms(place: string, link: string | null): string {
  return smsBody(`There is a new work order for ${place}.${link ? ` Details: ${link}.` : ""}`);
}

export function reminderSms(number: number, when: string | null, link: string | null): string {
  return smsBody(`Reminder, work order #${number}${when ? ` is scheduled for ${when}` : " is coming up"}.${link ? ` Details: ${link}.` : ""}`);
}

/** Sends one text. `body` must already be complete (see smsBody). Never throws. */
export async function sendSms(to: string | null | undefined, body: string, log?: SmsLog): Promise<boolean> {
  if (!smsConfigured()) return false;
  const number = toE164(to);
  if (!number) return false;
  const ok = await deliver(number, body);
  if (log) await logSms({ ...log, direction: "out", phone: number.slice(1), body, failed: !ok });
  return ok;
}

export async function logSms(m: SmsLog & { direction: "in" | "out"; phone: string; body: string; failed?: boolean; photos?: string[]; providerId?: string | null; handled?: boolean }) {
  const db = await getDb();
  try {
    const { handled, ...row } = m;
    // nothing for a person to read: we sent it, or it was dealt with automatically
    await db.insert(smsMessages).values({ ...row, readAt: m.direction === "out" || handled ? new Date() : null });
  } catch (e) {
    console.error("Could not record a text", e);
  }
}

async function deliver(number: string, body: string): Promise<boolean> {
  const sid = process.env.TWILIO_ACCOUNT_SID!;
  const api = (process.env.TWILIO_API_BASE || "https://api.twilio.com").replace(/\/$/, "");
  try {
    const res = await fetch(`${api}/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: number, From: process.env.TWILIO_PHONE_NUMBER!, Body: body }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return true;
    const err = (await res.json().catch(() => null)) as { code?: number; message?: string } | null;
    console.error("Text failed", res.status, err?.code, err?.message);
    // 21610: this person replied STOP. Forget their consent so we stop trying.
    if (err?.code === 21610) await recordOptOut(number);
    return false;
  } catch (e) {
    console.error("Text failed", e);
    return false;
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
  const gone = await db.delete(smsSignups).where(and(eq(smsSignups.phone, number.slice(1)))).returning({ id: smsSignups.id });
  return changed + gone.length;
}

/**
 * Checks that an incoming request really came from Twilio: it signs the full
 * address plus the sorted form fields with the auth token.
 */
export function validTwilioSignature(url: string, params: Record<string, string>, signature: string | null): boolean {
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token || !signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = crypto.createHmac("sha1", token).update(data).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
