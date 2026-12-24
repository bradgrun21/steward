import { and, asc, eq, type SQL } from "drizzle-orm";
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

/**
 * An organisation's admins. A client whose people only have client logins has
 * none, so its news goes to whoever runs the site instead of to nobody.
 */
export async function orgAdmins(orgId: string): Promise<{ name: string; email: string }[]> {
  const db = await getDb();
  const { users } = schema;
  const find = (where: SQL | undefined) =>
    db.select({ name: users.name, email: users.email }).from(users).where(and(eq(users.active, true), where)).orderBy(asc(users.email), asc(users.id)).limit(10);
  const own = await find(and(eq(users.orgId, orgId), eq(users.role, "admin")));
  return own.length ? own : find(eq(users.siteAdmin, true));
}

/** Emails the person a work order is assigned to, or every admin if nobody is. */
export async function notifyStaff(orgId: string, assignedToId: string | null, subject: string, text: string) {
  if (!emailConfigured()) return;
  const db = await getDb();
  const { users } = schema;
  const rows = assignedToId
    ? await db.select({ email: users.email }).from(users).where(and(eq(users.orgId, orgId), eq(users.active, true), eq(users.id, assignedToId)))
    : await orgAdmins(orgId);
  await sendEmail({ to: rows.map((r) => r.email), subject, text });
}
