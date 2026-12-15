"use server";

import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { rateLimited, str, type ActionState } from "@/lib/form";
import { sendSms, WELCOME_SMS } from "@/lib/sms";

const { users, smsSignups } = schema;

/** The organisation that runs the site: the site administrator's own. */
async function operatorOrgId(): Promise<string | null> {
  const db = await getDb();
  const named = process.env.SITE_ADMIN_EMAIL?.trim().toLowerCase();
  if (named) {
    const [u] = await db.select({ orgId: users.orgId }).from(users).where(eq(users.email, named)).limit(1);
    if (u) return u.orgId;
  }
  const [admin] = await db.select({ orgId: users.orgId }).from(users).where(eq(users.siteAdmin, true)).orderBy(asc(users.createdAt)).limit(1);
  if (admin) return admin.orgId;
  const [first] = await db.select({ orgId: users.orgId }).from(users).orderBy(asc(users.createdAt)).limit(1);
  return first?.orgId ?? null;
}

/** Records that someone agreed to receive job texts. Open to the public. */
export async function signUpForTexts(_prev: ActionState, fd: FormData): Promise<ActionState> {
  if (str(fd, "website")) return { ok: "You're signed up." }; // spam trap
  if (await rateLimited("text-signup", 10, 60 * 60 * 1000)) return { error: "Too many sign-ups from this device. Please try again later." };
  const name = str(fd, "name", 120);
  const company = str(fd, "company", 120) || null;
  let digits = str(fd, "phone", 40).replace(/\D/g, "");
  if (digits.length === 10) digits = `1${digits}`;
  if (!name) return { error: "Enter your name." };
  if (digits.length !== 11 || !digits.startsWith("1")) return { error: "Enter a US mobile number with area code." };
  if (fd.get("smsConsent") !== "on") return { error: "Tick the box to agree to receive text messages." };
  const orgId = await operatorOrgId();
  if (!orgId) return { error: "Sign-up isn't open yet. Please try again later." };
  const db = await getDb();
  const [already] = await db.select({ id: smsSignups.id }).from(smsSignups).where(and(eq(smsSignups.orgId, orgId), eq(smsSignups.phone, digits)));
  await db
    .insert(smsSignups)
    .values({ orgId, name, company, phone: digits })
    .onConflictDoUpdate({ target: [smsSignups.orgId, smsSignups.phone], set: { name, company, consentAt: new Date() } });
  // one confirmation text, the first time only
  if (!already) await sendSms(digits, WELCOME_SMS);
  return { ok: "You're signed up. Reply STOP to any message to opt out." };
}
