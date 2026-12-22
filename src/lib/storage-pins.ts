import { and, asc, eq, exists, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import type { inventoryScope } from "./inventory";
import { NO_PIN } from "./maps";

const { storagePlaces: places, locations, siteMaps: maps } = schema;
type Scope = NonNullable<ReturnType<typeof inventoryScope>>;

// All callers supply the verified inventory scope. A room inherits its building.
// A shared site plan has no building, but always belongs to this organization.
const building = sql<string>`coalesce(${locations.parentId}, ${locations.id})`;
const visible = (s: Scope) => and(eq(locations.orgId, s.orgId), inArray(building, s.buildings.map(b => b.id)));
const planFor = (s: Scope) => and(eq(maps.orgId, s.orgId), or(isNull(maps.locationId), eq(maps.locationId, building)));

// Separate from the inventory directory query so coordinates never travel to
// a user with Map turned off. Recheck the plan assignment each time it is read.
export async function storagePins(db: DB, s: Scope, hidden: readonly string[]) {
  if (hidden.includes("map")) return [];
  const rows = await db.select({
    id: places.id, name: places.name, room: locations.name, buildingId: building, locationId: locations.id,
    pinMapId: maps.id, pinX: places.pinX, pinY: places.pinY,
  }).from(places)
    .innerJoin(locations, eq(places.locationId, locations.id))
    .innerJoin(maps, eq(places.pinMapId, maps.id))
    .where(and(eq(places.orgId, s.orgId), isNotNull(places.reviewedBy), visible(s), planFor(s)))
    .orderBy(asc(locations.name), asc(places.name), asc(places.id));
  return rows.flatMap(({ room, name, pinX, pinY, ...p }) =>
    pinX !== null && pinX >= 0 && pinX <= 1 && pinY !== null && pinY >= 0 && pinY <= 1
      ? [{ ...p, pinX, pinY, label: p.locationId === p.buildingId ? name : room + " · " + name }]
      : []);
}

export async function storageMapData(db: DB, s: Scope, hidden: readonly string[]) {
  if (hidden.includes("map")) return null;
  const [pins, plans] = await Promise.all([
    storagePins(db, s, hidden),
    s.reviewer ? db.select({
      id: maps.id, name: maps.name, floor: maps.floor, image: maps.image, locationId: maps.locationId,
    }).from(maps).where(and(eq(maps.orgId, s.orgId),
      or(isNull(maps.locationId), inArray(maps.locationId, s.buildings.map(b => b.id)))))
      .orderBy(asc(maps.locationId), asc(maps.name), asc(maps.floor)) : [],
  ]);
  return {
    pins: Object.fromEntries(pins.map(({ id, pinMapId, pinX, pinY }) => [id, { pinMapId, pinX, pinY }])),
    plans: plans.map(({ floor, ...p }) => ({
      ...p, name: [p.name, floor, !p.locationId && "Whole site"].filter(Boolean).join(" · "),
    })),
  };
}

const coordinate = z.string().trim().min(1).transform(Number).pipe(z.number().min(0).max(1));
const point = z.object({ pinMapId: z.uuid(), pinX: coordinate, pinY: coordinate });

export async function saveStoragePin(db: DB, s: Scope, hidden: readonly string[], id: string, fd: FormData) {
  if (!s.reviewer || hidden.includes("map") || !z.uuid().safeParse(id).success) return false;
  const fields = { pinMapId: fd.get("pinMapId"), pinX: fd.get("pinX"), pinY: fd.get("pinY") };
  const clear = Object.values(fields).every(v => v === "");
  const pin = clear ? NO_PIN : point.safeParse(fields).data;
  if (!pin) return false;
  const targets = db.select({ id: locations.id }).from(locations)
    .where(and(visible(s), pin.pinMapId ? exists(db.select({ id: maps.id }).from(maps)
      .where(and(eq(maps.id, pin.pinMapId), planFor(s)))) : undefined));
  const result = await db.update(places).set(pin).where(and(
    eq(places.id, id), eq(places.orgId, s.orgId), isNotNull(places.reviewedBy),
    inArray(places.locationId, targets), clear ? isNotNull(places.pinMapId) : undefined,
  )).returning({ id: places.id });
  return result.length === 1;
}
