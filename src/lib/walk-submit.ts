import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import { itemInput, unitError, type inventoryScope } from "./inventory";
import { storageList, verifiedInventory } from "./inventory-data";
import { readPhoto, removeStored, savePhotos } from "./uploads";

const { inventoryEntries, inventoryStock, locations } = schema;
const rowInput = itemInput.extend({
  id: z.uuid().toLowerCase(), replaces: z.null(),
  // Product links are added deliberately on the item page. Stored names never come from the client.
  purchaseUrls: z.array(z.never()).max(0).default([]), photo: z.never().optional(),
});
const walkInput = z.array(rowInput).min(1).max(30);
type Row = z.infer<typeof rowInput>;
export type WalkResult = { ok: true; count: number } | { ok: false; error: string };

function key(r: Pick<Row, "buildingId" | "storageId" | "name" | "spot">) {
  const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return JSON.stringify([r.buildingId, r.storageId, normalize(r.name), normalize(r.spot)]);
}

const conflict = "An item changed since your last submission. Check Inventory before trying again.";
const denied = "Inventory access changed. Check the selected buildings and sign in again.";
const badPhoto = "Use one compressed JPEG up to 800 KB per item and up to 18 MB of photos per walk.";

async function walkPhotos(form: FormData, rows: Row[]) {
  const files = new Map<string, File>();
  const ids = new Set(rows.map(r => r.id));
  let total = 0;
  for (const [key, file] of form) {
    if (key === "rows") continue;
    const id = key.slice("photo:".length);
    if (!key.startsWith("photo:") || !ids.has(id) || files.has(id) ||
        !(file instanceof File) || file.type !== "image/jpeg" || file.size < 4 || file.size > 800_000) return null;
    total += file.size;
    if (total > 18_000_000) return null;
    const signature = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    if (signature[0] !== 255 || signature[1] !== 216 || signature[2] !== 255) return null;
    files.set(id, file);
  }
  return files;
}

async function samePhoto(orgId: string, stored: string | null, file: File | undefined) {
  if (!stored || !file) return !stored && !file;
  const prior = await readPhoto(orgId, stored);
  return !!prior && prior.data.equals(new Uint8Array(await file.arrayBuffer()));
}

export async function saveWalk(db: DB, scope: ReturnType<typeof inventoryScope>, input: unknown): Promise<WalkResult> {
  if (!scope) return { ok: false, error: denied };
  const form = input instanceof FormData ? input : null;
  if (form) {
    const json = form.get("rows");
    if (typeof json !== "string" || form.getAll("rows").length !== 1 || json.length > 300_000)
      return { ok: false, error: "Check the list of items and try again." };
    try { input = JSON.parse(json); }
    catch { return { ok: false, error: "Check the list of items and try again." }; }
  }
  if (!Array.isArray(input) || input.length > 30) return { ok: false, error: "Submit 1 to 30 items at a time." };
  const parsed = walkInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.some(i => i.path[1] === "unit") ? unitError :
    "Check the name, category, building and storage spot for each item." };
  const rows = parsed.data;
  if (new Set(rows.map(r => r.id)).size !== rows.length || new Set(rows.map(key)).size !== rows.length)
    return { ok: false, error: "This walk contains the same item twice. Remove the duplicate or correct its spot." };
  const buildings = [...new Set(rows.map(r => r.buildingId))];
  if (buildings.some(id => !scope.buildings.some(b => b.id === id))) return { ok: false, error: denied };
  const photos = form ? await walkPhotos(form, rows) : new Map<string, File>();
  if (!photos) return { ok: false, error: badPhoto };

  // Throw on a partial INSERT so a UUID collision cannot leave a partial walk.
  const collision = new Error(conflict);
  const photoFailure = new Error("Could not save the photos. Keep this walk open and try again.");
  const created: string[] = [];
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
      const extra = await tx.select({
        name: inventoryEntries.name, buildingId: inventoryStock.buildingId,
        storageId: inventoryStock.storageId, spot: inventoryStock.spot,
      }).from(inventoryStock).innerJoin(inventoryEntries, eq(inventoryEntries.id, inventoryStock.itemId))
        .where(and(eq(inventoryStock.orgId, scope.orgId), eq(inventoryEntries.orgId, scope.orgId),
          inArray(inventoryEntries.buildingId, scope.buildings.map(b => b.id)),
          inArray(inventoryStock.buildingId, buildings), inArray(inventoryEntries.state, ["pending", "approved"])));
      const byId = new Map(existing.map(r => [r.id, r]));
      const seen = new Set([...existing, ...extra].map(key));
      const additions: Row[] = [];
      for (const row of rows) {
        const prior = byId.get(row.id);
        if (prior) {
          // A retry must be the same user's exact saved item. Never overwrite on ID conflicts.
          if (prior.state !== "approved" || prior.proposedBy !== scope.userId || prior.replaces !== null || prior.buildingId !== row.buildingId ||
            prior.storageId !== row.storageId || prior.name !== row.name || prior.spot !== row.spot ||
            prior.category !== row.category || prior.notes !== row.notes || prior.quantity !== row.quantity ||
            prior.unit !== row.unit || prior.purchaseUrls.length ||
            !await samePhoto(scope.orgId, prior.photo, photos.get(row.id))) return { ok: false, error: conflict };
          continue;
        }
        if (seen.has(key(row))) return { ok: false, error: `“${row.name}” is already listed at that spot. Open Inventory to update the count.` };
        additions.push(row);
      }
      if (additions.length) {
        const names = new Map<string, string>();
        for (const row of additions) {
          const file = photos.get(row.id);
          if (!file) continue;
          const [name] = await savePhotos(scope.orgId, [file]).catch(() => { throw photoFailure; });
          if (!name) throw photoFailure;
          created.push(name);
          names.set(row.id, name);
        }
        const inserted = await tx.insert(inventoryEntries).values(additions.map(row => ({
          ...row, orgId: scope.orgId, state: "approved" as const, proposedBy: scope.userId, photo: names.get(row.id) ?? null,
        }))).onConflictDoNothing().returning({ id: inventoryEntries.id });
        if (inserted.length !== additions.length) throw collision;
      }
      return { ok: true, count: rows.length };
    });
  } catch (e) {
    await Promise.all(created.map(name => removeStored(scope.orgId, name)));
    if (e === photoFailure) return { ok: false, error: photoFailure.message };
    if (e === collision) return { ok: false, error: conflict };
    throw e;
  }
}
