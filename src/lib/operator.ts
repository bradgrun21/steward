import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

const { users } = schema;

/** The organisation that runs the site: the site administrator's own. */
export async function operatorOrgId(): Promise<string | null> {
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
