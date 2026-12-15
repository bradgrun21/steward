import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";

const { assets, locationNotes } = schema;

export type CapturePin = { id: string; kind: string; title: string; details: Record<string, string>; mapId: string; x: number; y: number; href: string };

/** Extinguishers, shutoffs and roof access that have been pinned to a map, for the shutoffs and safety view. */
export async function capturePins(orgId: string): Promise<CapturePin[]> {
  const db = await getDb();
  const [units, notes] = await Promise.all([
    db
      .select()
      .from(assets)
      .where(and(eq(assets.orgId, orgId), eq(assets.status, "active"), isNotNull(assets.kind), isNotNull(assets.pinMapId)))
      .orderBy(asc(assets.name)),
    db
      .select()
      .from(locationNotes)
      .where(and(eq(locationNotes.orgId, orgId), isNotNull(locationNotes.pinMapId)))
      .orderBy(asc(locationNotes.title)),
  ]);
  return [
    ...units.map((a) => ({ id: a.id, kind: a.kind!, title: a.name, details: a.details, mapId: a.pinMapId!, x: a.pinX ?? 0.5, y: a.pinY ?? 0.5, href: `/assets/${a.id}` })),
    ...notes.map((n) => ({ id: n.id, kind: n.kind, title: n.title, details: n.details, mapId: n.pinMapId!, x: n.pinX ?? 0.5, y: n.pinY ?? 0.5, href: `/locations/${n.locationId}` })),
  ];
}

/** Everything kept on these rooms or buildings: paint, lamps and roof access. */
export async function notesAt(orgId: string, locationIds: string[]) {
  if (!locationIds.length) return [];
  const db = await getDb();
  return db
    .select()
    .from(locationNotes)
    .where(and(eq(locationNotes.orgId, orgId), inArray(locationNotes.locationId, locationIds)))
    .orderBy(asc(locationNotes.title));
}

/** How many notes each room or building has. */
export async function noteCounts(orgId: string): Promise<Map<string, number>> {
  const db = await getDb();
  const rows = await db.select({ locationId: locationNotes.locationId }).from(locationNotes).where(eq(locationNotes.orgId, orgId));
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.locationId, (counts.get(r.locationId) ?? 0) + 1);
  return counts;
}
