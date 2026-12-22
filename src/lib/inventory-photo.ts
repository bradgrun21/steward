import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import type { inventoryScope } from "./inventory";
import { verifiedInventory } from "./inventory-data";
import { readPhoto } from "./uploads";

/** Accept only an item ID. Storage filenames stay on the server. */
export async function readInventoryPhoto(db: DB, scope: ReturnType<typeof inventoryScope>, id: string) {
  if (!scope || !z.uuid().safeParse(id).success || !await verifiedInventory(db, scope)) return null;
  const item = schema.inventoryEntries;
  const [row] = await db.select({ photo: item.photo }).from(item).where(and(
    eq(item.orgId, scope.orgId), eq(item.id, id),
    inArray(item.buildingId, scope.buildings.map(b => b.id)),
    inArray(item.state, ["approved", "pending"]),
  ));
  return row?.photo ? readPhoto(scope.orgId, row.photo) : null;
}
