import { and, asc, eq, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { schema, type DB } from "@/db";
import type { pilotScope } from "./assist-pilot";

const { assets, locations } = schema;
const building = alias(locations, "pilot_building");

export async function linkedEquipment(db: DB, scope: NonNullable<ReturnType<typeof pilotScope>>, filter?: { asset?: string; location?: string }) {
  return db.select({
    id: assets.id, name: assets.name, code: assets.code, manufacturer: assets.manufacturer,
    model: assets.model, location: locations.name, building: building.name,
  }).from(assets)
    .innerJoin(locations, and(eq(locations.id, assets.locationId), eq(locations.orgId, scope.orgId)))
    .innerJoin(building, and(eq(building.id, scope.buildingId), eq(building.orgId, scope.orgId),
      isNull(building.parentId), or(eq(locations.id, building.id), eq(locations.parentId, building.id))))
    .where(and(eq(assets.orgId, scope.orgId), eq(assets.status, "active"),
      filter?.asset ? eq(assets.id, filter.asset) : undefined,
      filter?.location && filter.location !== scope.buildingId ? eq(locations.id, filter.location) : undefined))
    .orderBy(asc(locations.name), asc(assets.name));
}

// Keep the original pilot list limited to its display fields. Linked search
// also needs the ID to open the authorized record under /assets.
export async function pilotEquipment(...args: Parameters<typeof linkedEquipment>) {
  const rows = await linkedEquipment(...args);
  return rows.map(({ name, code, manufacturer, model, location, building }) =>
    ({ name, code, manufacturer, model, location, building }));
}
