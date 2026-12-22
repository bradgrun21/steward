import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

// Email goes out through Resend when RESEND_API_KEY and EMAIL_FROM are set.
// Without them nothing is sent and the app still works: vendor links can be
// copied or opened in the user's own mail app from the work order page.

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

type Mail = { to: string | string[]; subject: string; text: string };

export async function sendEmail(msg: Mail): Promise<boolean> {
  return (await sendEmailStatus(msg)) === "sent";
}

// Retain ambiguous attempts so an interrupted request cannot cause a second send.
export async function sendEmailStatus(msg: Mail): Promise<"sent" | "failed" | "uncertain"> {
  if (!emailConfigured()) return "failed";
  const to = (Array.isArray(msg.to) ? msg.to : [msg.to]).filter(Boolean);
  if (!to.length) return "failed";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to, subject: msg.subject, text: msg.text }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.error("Email failed", res.status, await res.text().catch(() => ""));
    return res.ok ? "sent" : res.status >= 500 || res.status === 408 ? "uncertain" : "failed";
  } catch (e) {
    console.error("Email failed", e);
    return "uncertain";
  }
}

/** Emails the person a work order is assigned to, or every admin if nobody is. */
export async function notifyStaff(orgId: string, assignedToId: string | null, subject: string, text: string) {
  if (!emailConfigured()) return;
  const db = await getDb();
  const { users } = schema;
  const rows = await db
    .select({ email: users.email })
    .from(users)
    .where(
      and(eq(users.orgId, orgId), eq(users.active, true), assignedToId ? eq(users.id, assignedToId) : eq(users.role, "admin")),
    );
  await sendEmail({ to: rows.map((r) => r.email), subject, text });
}
