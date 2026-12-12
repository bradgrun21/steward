import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isUuid(id: string): boolean {
  return UUID.test(id);
}

export async function getAsset(orgId: string, id: string) {
  if (!isUuid(id)) return undefined;
  const db = await getDb();
  const [asset] = await db
    .select()
    .from(schema.assets)
    .where(and(eq(schema.assets.id, id), eq(schema.assets.orgId, orgId)));
  return asset;
}
