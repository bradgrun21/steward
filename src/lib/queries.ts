import { and, asc, eq, ne } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Location } from "@/db/schema";

const { locations, users, assets, vendors } = schema;

export type LocationOption = { id: string; label: string; parentId: string | null; name: string };

/** All locations for an organisation as "Building › Room" labels, sorted. */
export async function locationOptions(orgId: string, connection?: Pick<DB,"select">): Promise<LocationOption[]> {
  const db = connection ?? await getDb();
  const rows: Location[] = await db.select().from(locations).where(eq(locations.orgId, orgId));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return rows
    .map((r) => {
      const parent = r.parentId ? byId.get(r.parentId) : undefined;
      return {
        id: r.id,
        name: r.name,
        parentId: r.parentId,
        label: parent ? `${parent.name} › ${r.name}` : r.name,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Leaves out client logins: work, texts and events are only ever given to staff. */
export const isStaff = ne(users.role, "client");

export async function teamOptions(orgId: string) {
  const db = await getDb();
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.orgId, orgId), eq(users.active, true), isStaff))
    .orderBy(asc(users.name));
}

export async function assetOptions(orgId: string) {
  const db = await getDb();
  return db
    .select({ id: assets.id, name: assets.name, locationId: assets.locationId, category: assets.category })
    .from(assets)
    .where(and(eq(assets.orgId, orgId), eq(assets.status, "active")))
    .orderBy(asc(assets.name));
}

/** Returns the id only if it belongs to this organisation, otherwise null. */
export async function ownedId(
  table: typeof locations | typeof users | typeof assets,
  orgId: string,
  id: string | null | undefined,
): Promise<string | null> {
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const db = await getDb();
  const rows = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, id), eq(table.orgId, orgId), table === users ? isStaff : undefined))
    .limit(1);
  return rows[0]?.id ?? null;
}

export async function vendorOptions(orgId: string) {
  const db = await getDb();
  return db
    .select({ id: vendors.id, name: vendors.name })
    .from(vendors)
    .where(and(eq(vendors.orgId, orgId), eq(vendors.active, true)))
    .orderBy(asc(vendors.name));
}
