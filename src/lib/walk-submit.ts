import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import { itemInput, type inventoryScope } from "./inventory";
import { storageList, verifiedInventory } from "./inventory-data";

const { inventoryEntries, locations } = schema;
const rowInput = itemInput.extend({ id: z.uuid().toLowerCase(), replaces: z.null() });
const walkInput = z.array(rowInput).min(1).max(30);
type Row = z.infer<typeof rowInput>;
export type WalkResult = { ok: true; count: number } | { ok: false; error: string };

function key(r: Pick<Row, "buildingId" | "storageId" | "name" | "spot">) {
  const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return JSON.stringify([r.buildingId, r.storageId, normalize(r.name), normalize(r.spot)]);
}

const conflict = "An item changed since your last submission. Check Inventory and Review before trying again.";
const denied = "Inventory access changed. Check the selected buildings and sign in again.";

export async function proposeWalk(db: DB, scope: ReturnType<typeof inventoryScope>, input: unknown): Promise<WalkResult> {
  if (!scope) return { ok: false, error: denied };
  if (!Array.isArray(input) || input.length > 30) return { ok: false, error: "Submit 1 to 30 items at a time." };
  const parsed = walkInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the name, category, building and storage spot for each item." };
  const rows = parsed.data;
  if (new Set(rows.map(r => r.id)).size !== rows.length || new Set(rows.map(key)).size !== rows.length)
    return { ok: false, error: "This walk contains the same item twice. Remove the duplicate or correct its spot." };
  const buildings = [...new Set(rows.map(r => r.buildingId))];
  if (buildings.some(id => !scope.buildings.some(b => b.id === id))) return { ok: false, error: denied };

  // Throw on a partial INSERT so a UUID collision cannot leave a partial walk.
  const collision = new Error(conflict);
  try {
    return await db.transaction(async (tx): Promise<WalkResult> => {
      // Serialize walks sharing a building before looking for duplicates.
      const roots = await tx.select({ id: locations.id }).from(locations)
        .where(and(eq(locations.orgId, scope.orgId), inArray(locations.id, buildings), isNull(locations.parentId)))
        .orderBy(locations.id).for("update");
      if (roots.length !== buildings.length || !await verifiedInventory(tx, scope))
        return { ok: false, error: denied };

      if (rows.some(r => r.storageId)) {
        const places = await storageList(tx, scope);
        if (rows.some(r => r.storageId && !places.some(p => p.approved && p.id === r.storageId && p.buildingId === r.buildingId)))
          return { ok: false, error: "Choose an approved storage location in the selected building." };
      }

      const existing = await tx.select().from(inventoryEntries).where(and(
        eq(inventoryEntries.orgId, scope.orgId), inArray(inventoryEntries.buildingId, buildings),
        inArray(inventoryEntries.state, ["pending", "approved"])));
      const byId = new Map(existing.map(r => [r.id, r]));
      const seen = new Set(existing.map(key));
      const additions: Row[] = [];
      for (const row of rows) {
        const prior = byId.get(row.id);
        if (prior) {
          // A retry must be the same user's exact proposal. Never overwrite on ID conflicts.
          if (prior.proposedBy !== scope.userId || prior.replaces !== null || prior.buildingId !== row.buildingId ||
            prior.storageId !== row.storageId || prior.name !== row.name || prior.spot !== row.spot ||
            prior.category !== row.category || prior.notes !== row.notes) return { ok: false, error: conflict };
          continue;
        }
        if (seen.has(key(row))) return { ok: false, error: `“${row.name}” is already listed at that spot. Check Inventory or Review.` };
        additions.push(row);
      }
      if (additions.length) {
        const inserted = await tx.insert(inventoryEntries).values(additions.map(row => ({
          ...row, orgId: scope.orgId, proposedBy: scope.userId,
        }))).onConflictDoNothing().returning({ id: inventoryEntries.id });
        if (inserted.length !== additions.length) throw collision;
      }
      return { ok: true, count: rows.length };
    });
  } catch (e) {
    if (e === collision) return { ok: false, error: conflict };
    throw e;
  }
}
