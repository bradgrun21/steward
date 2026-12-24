import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { baseUrl } from "./base-url";
import { APP_NAME } from "./constants";
import { sendEmail } from "./notify";
import type { TabKey } from "./tabs";

const { invites, passwordResets, users, organizations } = schema;

export const INVITE_DAYS = 7;
const RESET_HOURS = 24;
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Links carry a long random secret. Only its hash is stored, so someone who
// could read the database still could not use a pending link.
function newToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 11);
}

/** Creates an invitation and returns its link. An earlier unused invite for the same email is replaced. */
export async function createInvite(v: {
  orgId: string;
  orgName: string;
  email: string;
  name: string | null;
  role: "admin" | "staff" | "client";
  canApprove?: boolean;
  hiddenTabs: TabKey[];
  invitedById: string;
}): Promise<{ link: string; emailed: boolean }> {
  const db = await getDb();
  const { token, hash } = newToken();
  await db.delete(invites).where(and(eq(invites.orgId, v.orgId), eq(invites.email, v.email), isNull(invites.acceptedAt)));
  await db.insert(invites).values({
    orgId: v.orgId,
    email: v.email,
    name: v.name,
    role: v.role,
    hiddenTabs: v.role === "staff" ? v.hiddenTabs : [],
    canApprove: v.role === "client" && !!v.canApprove,
    tokenHash: hash,
    invitedById: v.invitedById,
    expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
  });
  const link = `${await baseUrl()}/invite/${token}`;
  const emailed = await sendEmail({
    to: v.email,
    subject: `You're invited to ${v.orgName} on ${APP_NAME}`,
    text: `${v.name ? `Hi ${v.name},\n\n` : ""}You've been invited to join ${v.orgName} on ${APP_NAME}.\n\nChoose your password here (the link works for ${INVITE_DAYS} days):\n${link}\n`,
  });
  return { link, emailed };
}

/** The invitation behind a link, if it is still good. */
export async function findInvite(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const db = await getDb();
  const [row] = await db
    .select({ invite: invites, orgName: organizations.name })
    .from(invites)
    .innerJoin(organizations, eq(organizations.id, invites.orgId))
    .where(and(eq(invites.tokenHash, hashToken(token)), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())))
    .limit(1);
  return row ?? null;
}

/** Makes a one-time link for choosing a new password. Earlier unused links for the person stop working. */
export async function createReset(user: { id: string; orgId: string }): Promise<string> {
  const db = await getDb();
  const { token, hash } = newToken();
  await db.delete(passwordResets).where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)));
  await db.insert(passwordResets).values({
    orgId: user.orgId,
    userId: user.id,
    tokenHash: hash,
    expiresAt: new Date(Date.now() + RESET_HOURS * 3_600_000),
  });
  return `${await baseUrl()}/reset/${token}`;
}

export async function findReset(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const db = await getDb();
  const [row] = await db
    .select({ reset: passwordResets, user: users })
    .from(passwordResets)
    .innerJoin(users, eq(users.id, passwordResets.userId))
    .where(
      and(
        eq(passwordResets.tokenHash, hashToken(token)),
        isNull(passwordResets.usedAt),
        gt(passwordResets.expiresAt, new Date()),
        eq(users.active, true),
      ),
    )
    .limit(1);
  return row ?? null;
}
