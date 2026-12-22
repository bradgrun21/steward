import { z } from "zod";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { savePhotos, removeStored } from "./uploads";
import { inventoryScope, detailsInput, countLabel, stockRows, spotKey, type Item } from "./inventory";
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
  for (const row of rows) index.set(row.id, { ...row, hasPhoto: !!row.hasPhoto, extraStock: [], usedIn: [], restricted: false });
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

type SaveResult = { ok: true; id: string; pending: boolean } | { ok: false; error: string };
const denied = "Check the item, storage locations and usage links.";
const outdated = "This item changed. Reopen it to see the latest counts before editing.";
const failed = (error: string): SaveResult => ({ ok: false, error });

// A direct edit and a change proposal carry the revision originally viewed.
// Neither can silently overwrite a newer count, photo or set of room links.
export async function saveInventory(db: DB, s: Scope, input: unknown, direct: boolean,
  image?: File, removePhoto = false): Promise<SaveResult> {
  const parsed = detailsInput.safeParse(input);
  if (!parsed.success || (direct && !s.reviewer)) return failed(denied);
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

      let previous: typeof t.$inferSelect | undefined;
      if (replaces) {
        [previous] = await tx.select().from(t).where(and(visible(s), eq(t.id, replaces),
          eq(t.state, "approved"), eq(t.revision, revision))).for("update");
        if (!previous) return failed(outdated);
      }
      const occupied = new Set(rows.map(spotKey));
      const all = await listItems(tx, s);
      if (replaces && all.find(r => r.id === replaces)?.restricted) return failed(denied);
      if (all.some(item => item.id !== replaces && (item.state === "approved" || !item.replaces) &&
        sameName(item.name, fields.name) && stockRows(item).some(row => occupied.has(spotKey(row))))) {
        return failed("This item already exists at that spot. Open it to update the count.");
      }

      if (image) {
        try { [uploaded] = await savePhotos(s.orgId, [image]); }
        catch { throw badImage; }
        if (!uploaded?.endsWith(".jpg")) throw badImage;
      }
      const photo = uploaded ?? (removePhoto ? null : previous?.photo ?? null);
      const attribution = direct ? { reviewedBy: s.userId, reviewedAt: new Date() } : {};
      const orgId = s.orgId;
      let itemId: string;
      if (direct && previous) {
        itemId = previous.id;
        await tx.update(t).set({ ...fields, photo, revision: revision + 1, ...attribution })
          .where(and(visible(s), eq(t.id, itemId)));
        if (photo !== previous.photo) replacedFile = previous.photo;
        await tx.delete(stockTable).where(and(eq(stockTable.orgId, orgId), eq(stockTable.itemId, itemId)));
        await tx.delete(usesTable).where(and(eq(usesTable.orgId, orgId), eq(usesTable.itemId, itemId)));
      } else {
        const [record] = await tx.insert(t).values({ ...fields, photo, replaces, revision: previous?.revision ?? 0,
          orgId, proposedBy: s.userId, ...attribution, state: direct ? "approved" : "pending" }).returning({ id: t.id });
        itemId = record.id;
      }
      if (extraStock.length) await tx.insert(stockTable).values(extraStock.map((r, position) => ({ ...r, orgId, itemId, position })));
      if (usedIn.length) await tx.insert(usesTable).values(usedIn.map(locationId => ({ orgId, itemId, locationId })));
      return { ok: true, id: itemId, pending: !direct };
    });
    // Proposals can share the current picture. Remove a superseded file only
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

export async function propose(db: DB, s: Scope, input: unknown) {
  return (await saveInventory(db, s, input, false)).ok;
}

export async function review(db: DB, s: Scope, id: string, decision: string) {
  if (!s.reviewer || !["approved", "rejected", "archived"].includes(decision)) return false;
  const state = decision as "approved" | "rejected" | "archived";
  const stale = new Error("Previous record changed");
  try {
    return await db.transaction(async tx => {
      if (!await lockBuildings(tx, s)) return false;
      const all = await listItems(tx, s);
      const before = all.find(r => r.id === id);
      if (!before || (before.restricted && state !== "rejected")) return false;
      if (state === "approved") {
        const spots = new Set(stockRows(before).map(spotKey));
        if (all.some(r => r.state === "approved" && r.id !== before.replaces && sameName(r.name, before.name) &&
          stockRows(r).some(loc => spots.has(spotKey(loc))))) return false;
        if (before.replaces && all.find(r => r.id === before.replaces)?.restricted) return false;
      }
      const [row] = await tx.update(t).set({ state, reviewedBy: s.userId, reviewedAt: new Date() })
        .where(and(visible(s), eq(t.id, id), eq(t.state, state === "archived" ? "approved" : "pending")))
        .returning({ replaces: t.replaces, revision: t.revision });
      if (!row) return false;
      if (state === "approved" && row.replaces) {
        const [old] = await tx.update(t).set({ state: "archived" }).where(and(visible(s),
          eq(t.id, row.replaces), eq(t.state, "approved"), eq(t.revision, row.revision))).returning({ id: t.id });
        if (!old) throw stale;
      }
      return true;
    });
  } catch (error) {
    if (error === stale) return false;
    throw error;
  }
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
  const contents = new Map<string, string[]>();
  const approved = new Map(places.filter(p => p.approved).map(p => [p.id, p]));
  for (const item of items) {
    if (item.state !== "approved") continue;
    for (const row of stockRows(item)) {
      const place = row.storageId && approved.get(row.storageId);
      if (!place || row.buildingId !== place.buildingId) continue;
      const entries = contents.get(place.id) ?? [];
      entries.push([item.name, row.spot === place.name ? "" : row.spot,
        row.quantity === null ? "" : countLabel(row.quantity, item.unit)].filter(Boolean).join(" · "));
      contents.set(place.id, entries);
    }
  }
  return places.map(p => ({ ...p, contents: contents.get(p.id) ?? [] }));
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
