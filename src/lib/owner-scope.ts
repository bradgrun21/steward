import { and, eq } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Session } from "./auth";

// Recheck the real role because the site administrator may have a synthetic
// role or organization in a session. No fallback to an email or first user.
export async function ownerScope(session: Pick<Session, "user" | "org" | "siteAdmin" | "home"> | null, database?: DB) {
  if (!session || session.home || !session.siteAdmin) return null;
  const { user, org } = session;
  if (!user.siteAdmin || !user.active || user.role !== "admin" || user.orgId !== org.id || !user.id || !org.id)
    return null;
  const db = database ?? (await getDb());
  const { ownerBinding: b, users: u } = schema;
  const [binding] = await db
    .select({ ownerId: b.ownerId, orgId: b.orgId })
    .from(b)
    .innerJoin(u, and(eq(u.id, b.ownerId), eq(u.orgId, b.orgId)))
    .where(
      and(eq(b.ownerId, user.id), eq(b.orgId, org.id), eq(u.role, "admin"), eq(u.siteAdmin, true), eq(u.active, true)),
    )
    .limit(1);
  return binding ?? null;
}
