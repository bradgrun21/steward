import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { and, eq } from "drizzle-orm";
import { DATA_DIR, getDb, schema } from "@/db";
import type { Organization, User } from "@/db/schema";

const COOKIE = "steward_session";
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

let cachedSecret: Uint8Array | undefined;

function secret(): Uint8Array {
  if (cachedSecret) return cachedSecret;
  let value = process.env.SESSION_SECRET;
  if (!value) {
    if (process.env.NODE_ENV === "production" && process.env.DATABASE_URL) {
      throw new Error("SESSION_SECRET must be set in production");
    }
    // Single-server installs: keep a generated secret next to the database.
    const file = path.join(DATA_DIR, "session-secret");
    if (fs.existsSync(file)) {
      value = fs.readFileSync(file, "utf8").trim();
    } else {
      value = crypto.randomBytes(32).toString("hex");
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(file, value, { mode: 0o600 });
    }
  }
  cachedSecret = new TextEncoder().encode(value);
  return cachedSecret;
}

export async function createSession(userId: string) {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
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

export type Session = { user: User; org: Organization };

export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  let userId: string | undefined;
  try {
    userId = (await jwtVerify(token, secret(), { algorithms: ["HS256"] })).payload.sub;
  } catch {
    return null;
  }
  if (!userId) return null;
  const db = await getDb();
  const rows = await db
    .select({ user: schema.users, org: schema.organizations })
    .from(schema.users)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.users.orgId))
    .where(and(eq(schema.users.id, userId), eq(schema.users.active, true)))
    .limit(1);
  return rows[0] ?? null;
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
