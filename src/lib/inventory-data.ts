import { z } from "zod";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { savePhotos, removeStored } from "./uploads";
import { cleanInventoryUnit, countingUnit, unitError, inventoryScope, detailsInput, MAX_COUNT, stockRows, spotKey, type Item } from "./inventory";
const { locations: l, inventoryEntries: t, inventoryStock: stockTable, inventoryUses: usesTable } = schema;
type Scope = NonNullable<ReturnType<typeof inventoryScope>>;

export async function verifiedInventory(db: DB, scope: Scope | null) {
  if (!scope) return null;
  const roots = await db.select({ id: l.id }).from(l).where(and(eq(l.orgId, scope.orgId),
    isNull(l.parentId), inArray(l.id, scope.buildings.map(b => b.id))));
  return roots.length === scope.buildings.length ? scope : null;
}

function visible(s: Scope) {
  return and(eq(t.orgId, s.orgId), inArray(t.buildingId, s.buildings.map(b => b.id)));
}

export async function listItems(db: DB, s: Scope): Promise<Item[]> {
  const [rows, stock, uses, allowed] = await Promise.all([
    db.select({ id: t.id, name: t.name, category: t.category, spot: t.spot,
      storageId: t.storageId, notes: t.notes, buildingId: t.buildingId, state: t.state, replaces: t.replaces,
      quantity: t.quantity, unit: t.unit, purchaseUrls: t.purchaseUrls, revision: t.revision, hasPhoto: isNotNull(t.photo) })
      .from(t).where(and(visible(s), inArray(t.state, ["approved", "pending"]))).orderBy(t.name),
    db.select().from(stockTable).where(eq(stockTable.orgId, s.orgId)).orderBy(stockTable.position),
    db.select().from(usesTable).where(eq(usesTable.orgId, s.orgId)),
    allowedLocations(db, s),
  ]);
  const valid = new Set(allowed.map(l => l.id));
  const scopes = new Set(s.buildings.map(b => b.id));
  const index = new Map<string, Item>();
  for (const row of rows) index.set(row.id, { ...row, unit: cleanInventoryUnit(row.unit), hasPhoto: !!row.hasPhoto, extraStock: [], usedIn: [], restricted: false });
  for (const { itemId, buildingId, spot, storageId, quantity } of stock) {
    const row = index.get(itemId);
    if (!row) continue;
    if (scopes.has(buildingId)) row.extraStock.push({ buildingId, storageId, spot, quantity });
    else row.restricted = true;
  }
  for (const { itemId, locationId } of uses) {
    const row = index.get(itemId);
    if (!row) continue;
    if (valid.has(locationId)) row.usedIn.push(locationId);
    else row.restricted = true;
  }
  return [...index.values()];
}

// Use the same ordered building locks as supply walks, including a second
// storage spot in another building. Concurrent saves cannot double-count it.
async function lockBuildings(tx: DB, s: Scope) {
  const locked = await tx.select({ id: l.id }).from(l).where(and(
    eq(l.orgId, s.orgId), isNull(l.parentId), inArray(l.id, s.buildings.map(b => b.id)),
  )).orderBy(l.id).for("update");
  return locked.length === s.buildings.length;
}

function sameName(a: string, b: string) {
  const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
  return normalize(a) === normalize(b);
}

type SaveResult = { ok: true; id: string } | { ok: false; error: string };
const denied = "Check the item, storage locations and usage links.";
const outdated = "This item changed. Reopen it to see the latest counts before editing.";
const failed = (error: string): SaveResult => ({ ok: false, error });

// All authorized inventory staff save directly. The previous revision is
// checked even when a pre-existing draft is deliberately finished.
export async function saveInventory(db: DB, s: Scope, input: unknown,
  image?: File, removePhoto = false): Promise<SaveResult> {
  const parsed = detailsInput.safeParse(input);
  if (!parsed.success) return failed(parsed.error.issues.some(i => i.path[0] === "unit") ? unitError : denied);
  const { extraStock, usedIn, revision, replaces, ...fields } = parsed.data;
  const rows = stockRows(parsed.data);
  if (new Set(rows.map(spotKey)).size !== rows.length) return failed("Each storage spot needs a different room, shelf or bin.");
  if (new Set(usedIn).size !== usedIn.length || (image && (removePhoto || image.size > 800000 || !image.size ||
    image.type !== "image/jpeg"))) return failed("Check the room links and choose a smaller photo.");
  const active = new Set(s.buildings.map(b => b.id));
  if (rows.some(row => !active.has(row.buildingId))) return failed(denied);

  let uploaded: string | undefined;
  let replacedFile: string | null = null;
  const badImage = new Error("Invalid photo");
  try {
    const result = await db.transaction(async (tx): Promise<SaveResult> => {
      if (!await lockBuildings(tx, s)) return failed(denied);
      const allowed = await allowedLocations(tx, s);
      if (usedIn.some(id => !allowed.some(l => l.id === id))) return failed(denied);
      const places = await storageList(tx, s, allowed);
      if (rows.some(row => row.storageId && !places.some(p => p.id === row.storageId && p.approved &&
        p.buildingId === row.buildingId))) return failed(denied);

      const all = await listItems(tx, s);
      let previous: typeof t.$inferSelect | undefined;
      let draft: typeof t.$inferSelect | undefined;
      if (replaces) {
        [previous] = await tx.select().from(t).where(and(visible(s), eq(t.id, replaces),
          inArray(t.state, ["approved", "pending"]), eq(t.revision, revision))).for("update");
        if (!previous) return failed(outdated);
        if (all.find(r => r.id === replaces)?.restricted) return failed(denied);
        // Old suggestions are never published in bulk. Saving one checks the
        // original again and preserves the stable link to the live item.
        if (previous.state === "pending" && previous.replaces) {
          draft = previous;
          [previous] = await tx.select().from(t).where(and(visible(s), eq(t.id, previous.replaces),
            eq(t.state, "approved"), eq(t.revision, revision))).for("update");
          if (!previous) return failed("The original has changed. Open the current item to make this edit.");
          if (all.find(r => r.id === previous?.id)?.restricted) return failed(denied);
        }
      }
      const occupied = new Set(rows.map(spotKey));
      if (all.some(item => item.id !== replaces && item.id !== previous?.id && item.state === "approved" &&
        sameName(item.name, fields.name) && stockRows(item).some(row => occupied.has(spotKey(row))))) {
        return failed("This item already exists at that spot. Open it to update the count.");
      }

      if (image) {
        try { [uploaded] = await savePhotos(s.orgId, [image]); }
        catch { throw badImage; }
        if (!uploaded?.endsWith(".jpg")) throw badImage;
      }
      const photo = uploaded ?? (removePhoto ? null : (draft ?? previous)?.photo ?? null);
      const orgId = s.orgId;
      let itemId: string;
      if (previous) {
        itemId = previous.id;
        await tx.update(t).set({ ...fields, photo, revision: revision + 1, state: "approved" })
          .where(and(visible(s), eq(t.id, itemId)));
        if (draft) await tx.update(t).set({ state: "archived" }).where(and(visible(s), eq(t.id, draft.id)));
        if (photo !== previous.photo) replacedFile = previous.photo;
        await tx.delete(stockTable).where(and(eq(stockTable.orgId, orgId), eq(stockTable.itemId, itemId)));
        await tx.delete(usesTable).where(and(eq(usesTable.orgId, orgId), eq(usesTable.itemId, itemId)));
      } else {
        const [record] = await tx.insert(t).values({ ...fields, photo, orgId, proposedBy: s.userId, state: "approved" }).returning({ id: t.id });
        itemId = record.id;
      }
      if (extraStock.length) await tx.insert(stockTable).values(extraStock.map((r, position) => ({ ...r, orgId, itemId, position })));
      if (usedIn.length) await tx.insert(usesTable).values(usedIn.map(locationId => ({ orgId, itemId, locationId })));
      return { ok: true, id: itemId };
    });
    // Older drafts can share the current picture. Remove a superseded file only
    // when there are no other references to it, including retained history.
    uploaded = undefined;
    if (replacedFile) {
      const name: string = replacedFile;
      const [shared] = await db.select({ id: t.id }).from(t).where(and(eq(t.orgId, s.orgId), eq(t.photo, name))).limit(1);
      if (!shared) await removeStored(s.orgId, name);
    }
    return result;
  } catch (error) {
    if (uploaded) await removeStored(s.orgId, uploaded);
    if (error === badImage) return failed("Could not save that picture. Try another photo.");
    throw error;
  }
}

export async function archiveItem(db: DB, s: Scope, id: string) {
  if (!s.reviewer || !z.uuid().safeParse(id).success) return false;
  return db.transaction(async tx => {
    if (!await lockBuildings(tx, s)) return false;
    const item = (await listItems(tx, s)).find(r => r.id === id);
    if (!item || item.restricted) return false;
    const [row] = await tx.update(t).set({ state: "archived", reviewedBy: s.userId, reviewedAt: new Date() })
      .where(and(visible(s), eq(t.id, id), inArray(t.state, ["approved", "pending"]))).returning({ id: t.id });
    return !!row;
  });
}

const newCount = z.object({
  itemId: z.uuid(), revision: z.number().int().nonnegative(), spotIndex: z.number().int().min(0).max(49),
  quantity: z.number().int().min(0).max(MAX_COUNT), unit: countingUnit,
});

// A rescan is an absolute count at one spot. Never replace product data with
// a model's guess or apply a count to another spot if the list has changed.
export async function setScannedCount(db: DB, s: Scope, input: unknown): Promise<{ok:true} | {ok:false;error:string}> {
  const parsed = newCount.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.some(i => i.path[0] === "unit") ? unitError : "Enter a whole count from 0 to 999,999." };
  const { itemId, revision, spotIndex, quantity, unit } = parsed.data;
  return db.transaction(async tx => {
    if (!await lockBuildings(tx, s)) return { ok: false, error: denied };
    const item = (await listItems(tx, s)).find(i => i.id === itemId && i.state === "approved");
    if (!item || item.restricted || item.revision !== revision) return { ok: false, error: outdated };
    const spot = stockRows(item)[spotIndex];
    if (!spot) return { ok: false, error: outdated };
    if (item.unit && unit && item.unit !== unit) return { ok: false, error: "Use the existing unit for this item." };
    if (spot.storageId && !(await storageList(tx, s)).some(p => p.approved && p.id === spot.storageId &&
      p.buildingId === spot.buildingId)) return { ok: false, error: denied };
    const [updated] = await tx.update(t).set({ revision: revision + 1, unit: item.unit || unit,
      ...(spotIndex === 0 ? { quantity } : {}) }).where(and(visible(s), eq(t.id, itemId),
      eq(t.state, "approved"), eq(t.revision, revision))).returning({ id: t.id });
    if (!updated) return { ok: false, error: outdated };
    if (spotIndex > 0) {
      const [row] = await tx.update(stockTable).set({ quantity }).where(and(eq(stockTable.orgId, s.orgId),
        eq(stockTable.itemId, itemId), eq(stockTable.position, spotIndex - 1),
        eq(stockTable.buildingId, spot.buildingId))).returning({ id: stockTable.itemId });
      if (!row) throw new Error("Storage spot changed during count.");
    }
    return { ok: true };
  });
}

const places = schema.storagePlaces;

export async function allowedLocations(db: DB, s: Scope) {
  const roots = s.buildings.map(b => b.id);
  const rooms = await db.select({ id: l.id, name: l.name, parentId: l.parentId }).from(l)
    .where(and(eq(l.orgId, s.orgId), inArray(l.parentId, roots)));
  return [...rooms.map(r => ({ id: r.id, buildingId: r.parentId!, room: r.name })),
    ...roots.map(id => ({ id, buildingId: id, room: "" }))];
}

export type StorageLocation = Awaited<ReturnType<typeof allowedLocations>>[number];

export async function storageList(db: DB, s: Scope, allowed?: StorageLocation[]) {
  const locations = new Map((allowed ?? await allowedLocations(db, s)).map(r => [r.id, r]));
  const rows = await db.select({ id: places.id, name: places.name, locationId: places.locationId,
    reviewer: places.reviewedBy }).from(places).where(and(eq(places.orgId, s.orgId),
      inArray(places.locationId, [...locations.keys()]))).orderBy(places.name);
  return rows.map(({ reviewer, ...row }) => {
    const { buildingId, room } = locations.get(row.locationId)!;
    return { ...row, buildingId, room, approved: !!reviewer, label: [room, row.name].filter(Boolean).join(" · ") };
  });
}
export type StoragePlace = Awaited<ReturnType<typeof storageList>>[number];

export function storageContents(places: StoragePlace[], items: Awaited<ReturnType<typeof listItems>>) {
  // Count a supply once per closet, even when it has stock on several shelves.
  type Supply = Pick<Item, "id" | "name" | "revision" | "restricted" | "unit"> & {
    spots: { spot: string; spotIndex: number; quantity: number | null }[];
  };
  const approved = new Map(places.filter(p => p.approved).map(p => [p.id, { place: p, supplies: new Map<string, Supply>() }]));
  for (const item of items) {
    if (item.state !== "approved") continue;
    // The index belongs to the whole product, before filtering by closet.
    for (const [spotIndex, row] of stockRows(item).entries()) {
      const group = row.storageId && approved.get(row.storageId);
      if (!group || row.buildingId !== group.place.buildingId) continue;
      const { supplies, place } = group;
      let supply = supplies.get(item.id);
      if (!supply) {
        const { id, name, revision, restricted, unit } = item;
        supply = { id, name, revision, restricted, unit, spots: [] };
        supplies.set(item.id, supply);
      }
      supply.spots.push({ spot: row.spot === place.name ? "" : row.spot, spotIndex, quantity: row.quantity });
    }
  }
  return places.map(p => ({ ...p, contents: Array.from(approved.get(p.id)?.supplies.values() ?? []) }));
}

const storageChange = z.strictObject({
  itemId: newCount.shape.itemId,
  revision: newCount.shape.revision,
  spotIndex: newCount.shape.spotIndex,
  quantity: newCount.shape.quantity.nullable(),
});
export type StorageCountChange = z.infer<typeof storageChange>;

// One closet count is atomic. A product can have several shelves in this
// closet, but all of those edits share one revision and must commit together.
export async function setStorageCounts(db: DB, s: Scope, storageId: string, changes: unknown):
  Promise<{ ok: true } | { ok: false; error: string }> {
  if (!z.uuid().safeParse(storageId).success) return { ok: false, error: denied };
  const parsed = z.array(storageChange).min(1).safeParse(changes);
  if (!parsed.success) return { ok: false, error: "Enter a whole count from 0 to 999,999 or leave it blank." };
  const conflict = new Error("An item changed. No counts were saved. Cancel and edit again to see the latest counts.");
  try {
    return await db.transaction(async tx => {
      if (!await lockBuildings(tx, s)) return { ok: false, error: denied };
      const place = (await storageList(tx, s)).find(p => p.id === storageId && p.approved);
      if (!place) return { ok: false, error: denied };
      const items = new Map((await listItems(tx, s)).map(i => [i.id, i]));
      const edits = new Map<Item, Map<number, number | null>>();
      for (const { itemId, revision, spotIndex, quantity } of parsed.data) {
        const item = items.get(itemId);
        if (!item || item.state !== "approved" || item.restricted || item.revision !== revision) throw conflict;
        const row = stockRows(item)[spotIndex];
        if (!row || row.storageId !== storageId || row.buildingId !== place.buildingId) throw conflict;
        const spots = edits.get(item) ?? new Map<number, number | null>();
        if (spots.has(spotIndex)) throw conflict;
        spots.set(spotIndex, quantity);
        edits.set(item, spots);
      }

      for (const [item, spots] of edits) {
        const [updated] = await tx.update(t).set({ revision: item.revision + 1, quantity: spots.get(0) })
          .where(and(visible(s), eq(t.id, item.id), eq(t.state, "approved"), eq(t.revision, item.revision)))
          .returning({ id: t.id });
        if (!updated) throw conflict;
        for (const [spotIndex, quantity] of spots) {
          if (spotIndex === 0) continue;
          const [row] = await tx.update(stockTable).set({ quantity }).where(and(
            eq(stockTable.orgId, s.orgId), eq(stockTable.itemId, item.id), eq(stockTable.position, spotIndex - 1),
            eq(stockTable.storageId, storageId), eq(stockTable.buildingId, place.buildingId),
            eq(stockTable.spot, item.extraStock[spotIndex - 1].spot),
          )).returning({ id: stockTable.itemId });
          if (!row) throw conflict;
        }
      }
      return { ok: true };
    });
  } catch (error) {
    if (error === conflict) return { ok: false, error: conflict.message };
    throw error;
  }
}

export async function suggestPlace(db: DB, s: Scope, locationId: string, input: unknown) {
  const parsed = z.string().trim().min(1).max(90).safeParse(input);
  if (!parsed.success || !(await allowedLocations(db, s)).some(r => r.id === locationId)) return false;
  const name = parsed.data.replace(/\s+/g, " ");
  const rows = await db.insert(places).values({ orgId: s.orgId, locationId, name,
    normalized: name.toLowerCase(), proposedBy: s.userId }).onConflictDoNothing().returning({ id: places.id });
  return !!rows.length;
}

export async function decidePlace(db: DB, s: Scope, id: string, decision: string) {
  if (!s.reviewer || !z.uuid().safeParse(id).success || !["approve", "reject"].includes(decision)) return false;
  const condition = and(eq(places.orgId, s.orgId), eq(places.id, id), isNull(places.reviewedBy),
    inArray(places.locationId, (await allowedLocations(db, s)).map(r => r.id)));
  const result = decision === "approve"
    ? await db.update(places).set({ reviewedBy: s.userId, reviewedAt: new Date() }).where(condition).returning({ id: places.id })
    : await db.delete(places).where(condition).returning({ id: places.id });
  return !!result.length;
}
