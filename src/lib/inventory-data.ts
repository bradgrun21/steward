import { z } from "zod";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { inventoryScope, itemInput } from "./inventory";
const { locations: l, inventoryEntries: t } = schema;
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

export function listItems(db: DB, s: Scope) {
  return db.select({ id: t.id, name: t.name, category: t.category, spot: t.spot,
    storageId: t.storageId, notes: t.notes, buildingId: t.buildingId, state: t.state, replaces: t.replaces })
    .from(t).where(and(visible(s), inArray(t.state, ["approved", "pending"]))).orderBy(t.name);
}

export async function propose(db: DB, s: Scope, input: unknown) {
  const parsed = itemInput.safeParse(input);
  if (!parsed.success || !s.buildings.some(b => b.id === parsed.data.buildingId)) return false;
  const item = parsed.data;
  if (item.storageId && !(await storageList(db, s)).some(p => p.id === item.storageId && p.approved && p.buildingId === item.buildingId)) return false;
  if (item.replaces) {
    const [old] = await db.select({ id: t.id }).from(t).where(and(visible(s),
      eq(t.id, item.replaces), eq(t.state, "approved")));
    if (!old) return false;
  }
  await db.insert(t).values({ ...item, orgId: s.orgId, proposedBy: s.userId });
  return true;
}

export async function review(db: DB, s: Scope, id: string, decision: string) {
  if (!s.reviewer || !["approved", "rejected", "archived"].includes(decision)) return false;
  const state = decision as "approved" | "rejected" | "archived";
  const stale = new Error("Previous record changed");
  try {
    return await db.transaction(async tx => {
      const [row] = await tx.update(t).set({ state, reviewedBy: s.userId, reviewedAt: new Date() })
        .where(and(visible(s), eq(t.id, id), eq(t.state, state === "archived" ? "approved" : "pending")))
        .returning({ replaces: t.replaces });
      if (!row) return false;
      if (state === "approved" && row.replaces) {
        const [old] = await tx.update(t).set({ state: "archived" }).where(and(visible(s),
          eq(t.id, row.replaces), eq(t.state, "approved"))).returning({ id: t.id });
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
    const place = item.storageId && approved.get(item.storageId);
    if (!place || item.state !== "approved" || item.buildingId !== place.buildingId) continue;
    const rows = contents.get(place.id) ?? [];
    rows.push(item.spot === place.name ? item.name : item.name + " · " + item.spot);
    contents.set(place.id, rows);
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
