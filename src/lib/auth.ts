import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization, User } from "@/db/schema";
import { appSecret } from "./app-secret";
import { cleanTabs, extrasOff, type TabKey } from "./tabs";

const COOKIE = "steward_session";
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

function secret(): Uint8Array {
  return new TextEncoder().encode(appSecret());
}

/**
 * Signs the person in. `actingOrgId` is only honoured for the site
 * administrator: it is the client they have opened.
 */
export async function createSession(user: { id: string; tokenVersion: number }, actingOrgId?: string | null) {
  const token = await new SignJWT({ v: user.tokenVersion, ...(actingOrgId ? { org: actingOrgId } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function destroySession() {
  (await cookies()).delete(COOKIE);
}

export type Session = {
  /** The signed-in person. While the site administrator has a client open, orgId and role describe that client. */
  user: User;
  /** The organisation being worked in. */
  org: Organization;
  siteAdmin: boolean;
  /** Set while the site administrator has another client open: their own organisation. */
  home: Organization | null;
  /** Screens this person may not open. For admins, only the extras the organisation hasn't switched on. */
  hidden: TabKey[];
};

function isSiteAdmin(user: User): boolean {
  const named = process.env.SITE_ADMIN_EMAIL?.trim().toLowerCase();
  return user.siteAdmin || (!!named && user.email === named);
}

export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  let userId: string | undefined;
  let version = 0;
  let acting: string | undefined;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    userId = payload.sub;
    if (typeof payload.v === "number") version = payload.v;
    if (typeof payload.org === "string") acting = payload.org;
  } catch {
    return null;
  }
  if (!userId) return null;
  const db = await getDb();
  const [row] = await db
    .select({ user: schema.users, org: schema.organizations })
    .from(schema.users)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.users.orgId))
    .where(and(eq(schema.users.id, userId), eq(schema.users.active, true)))
    .limit(1);
  // A changed password raises the version, which ends every older session.
  if (!row || row.user.tokenVersion !== version) return null;

  const siteAdmin = isSiteAdmin(row.user);
  if (siteAdmin) {
    const user: User = { ...row.user, role: "admin" };
    if (acting && acting !== row.org.id) {
      const [client] = await db.select().from(schema.organizations).where(eq(schema.organizations.id, acting)).limit(1);
      if (client) return { user: { ...user, orgId: client.id }, org: client, siteAdmin, home: row.org, hidden: extrasOff(client) };
    }
    return { user, org: row.org, siteAdmin, home: null, hidden: extrasOff(row.org) };
  }
  const hidden = [...new Set([...(row.user.role === "staff" ? cleanTabs(row.user.hiddenTabs) : []), ...extrasOff(row.org)])];
  return { user: row.user, org: row.org, siteAdmin: false, home: null, hidden };
});

export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

export async function requireAdmin(): Promise<Session> {
  const s = await requireSession();
  if (s.user.role !== "admin") redirect("/dashboard");
  return s;
}

/** For a screen that belongs to a tab: staff who have every listed tab switched off are sent home. */
export async function requireTab(...tabs: TabKey[]): Promise<Session> {
  const s = await requireSession();
  if (tabs.every((t) => s.hidden.includes(t))) redirect("/dashboard");
  return s;
}

export async function requireSiteAdmin(): Promise<Session> {
  const s = await requireSession();
  if (!s.siteAdmin) redirect("/dashboard");
  return s;
}
