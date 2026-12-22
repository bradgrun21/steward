import { and, asc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { MapMarker, SiteMap } from "@/db/schema";
import { ACTIVE_STATUSES } from "./constants";
import { SAFETY_KINDS, safetyKind } from "./safety";

const { siteMaps, mapMarkers, locations, workOrders, focusItems, pmTasks, vendors, assets } = schema;

export type PinSpot = { pinMapId: string | null; pinX: number | null; pinY: number | null };
export const NO_PIN: PinSpot = { pinMapId: null, pinX: null, pinY: null };

/** One numbered marker on a map picture. */
export type Pin = {
  n: number;
  x: number;
  y: number;
  title: string;
  /** the vendor says it's done and the team hasn't checked yet */
  waiting?: boolean;
  /** a piece of equipment rather than work to do */
  asset?: boolean;
  /** A saved storage location that stays pinned between jobs. */
  storage?: boolean;
  /** a shutoff or safety item: this letter code shows instead of the number */
  code?: string;
  /** equipment: the number painted on the unit, shown instead of the running number */
  label?: string | null;
  /** equipment: a small picture for what it is */
  icon?: string | null;
  href?: string;
};

export type MapChoice = Pick<SiteMap, "id" | "name" | "image">;

export async function listMaps(orgId: string): Promise<SiteMap[]> {
  const db = await getDb();
  return db.select().from(siteMaps).where(eq(siteMaps.orgId, orgId)).orderBy(asc(siteMaps.name));
}

export type PlacedMap = SiteMap & { building: string | null };

/**
 * Maps with the building each is a plan of, whole-site maps first, then by
 * building and floor.
 */
export async function placedMaps(orgId: string): Promise<PlacedMap[]> {
  const db = await getDb();
  const rows = await db
    .select({ m: siteMaps, building: locations.name })
    .from(siteMaps)
    .leftJoin(locations, eq(locations.id, siteMaps.locationId))
    .where(eq(siteMaps.orgId, orgId));
  return rows
    .map((r) => ({ ...r.m, building: r.building }))
    .sort(
      (a, b) =>
        Number(!!a.building) - Number(!!b.building) ||
        (a.building ?? "").localeCompare(b.building ?? "") ||
        (a.floor ?? "").localeCompare(b.floor ?? "", undefined, { numeric: true }) ||
        a.name.localeCompare(b.name),
    );
}

export async function listMarkers(orgId: string): Promise<MapMarker[]> {
  const db = await getDb();
  const rows = await db.select().from(mapMarkers).where(eq(mapMarkers.orgId, orgId)).orderBy(asc(mapMarkers.createdAt));
  // shutoffs first, in the order the kinds are listed
  const rank = (k: string) => SAFETY_KINDS.findIndex((x) => x.id === safetyKind(k).id);
  return rows.sort((a, b) => rank(a.kind) - rank(b.kind));
}

/**
 * Reads the pin fields a PinPicker posts. Returns null when the form has no
 * picker at all, so callers can leave an existing pin alone.
 */
export async function parsePin(orgId: string, fd: FormData): Promise<PinSpot | null> {
  if (!fd.has("pinMapId")) return null;
  const mapId = String(fd.get("pinMapId") ?? "");
  const x = Number(fd.get("pinX"));
  const y = Number(fd.get("pinY"));
  if (!/^[0-9a-f-]{36}$/.test(mapId) || !fd.get("pinX") || !fd.get("pinY")) return NO_PIN;
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return NO_PIN;
  const db = await getDb();
  const [map] = await db
    .select({ id: siteMaps.id })
    .from(siteMaps)
    .where(and(eq(siteMaps.id, mapId), eq(siteMaps.orgId, orgId)));
  return map ? { pinMapId: map.id, pinX: x, pinY: y } : NO_PIN;
}

export type OpenPin = {
  key: string;
  kind: "work_order" | "focus" | "asset";
  mapId: string;
  x: number;
  y: number;
  title: string;
  href: string;
  waiting: boolean;
  vendorId: string | null;
  vendorName: string | null;
  focusId: string | null;
  /** "#12 Monthly weed pulling" or the recurring task's name */
  parent: string | null;
  label?: string | null;
  icon?: string | null;
  assetId?: string;
};

/**
 * Everything pinned that still needs doing: active work orders, and focus
 * items the team hasn't checked off. Closing a work order or ticking an item
 * takes its pin off the map.
 */
export async function openPins(orgId: string): Promise<OpenPin[]> {
  const db = await getDb();
  const [wos, items] = await Promise.all([
    db
      .select({ wo: workOrders, vendorName: vendors.name })
      .from(workOrders)
      .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
      .where(and(eq(workOrders.orgId, orgId), inArray(workOrders.status, ACTIVE_STATUSES), isNotNull(workOrders.pinMapId))),
    db
      .select({ f: focusItems, wo: workOrders, task: pmTasks })
      .from(focusItems)
      .leftJoin(workOrders, eq(workOrders.id, focusItems.workOrderId))
      .leftJoin(pmTasks, eq(pmTasks.id, focusItems.pmTaskId))
      .where(
        and(
          eq(focusItems.orgId, orgId),
          eq(focusItems.done, false),
          isNotNull(focusItems.pinMapId),
          or(isNull(focusItems.workOrderId), inArray(workOrders.status, ACTIVE_STATUSES)),
        ),
      )
      .orderBy(asc(focusItems.createdAt)),
  ]);
  const vendorIds = [...new Set(items.map((i) => i.wo?.vendorId ?? i.task?.vendorId).filter((v): v is string => !!v))];
  const names = vendorIds.length
    ? new Map((await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(inArray(vendors.id, vendorIds))).map((v) => [v.id, v.name]))
    : new Map<string, string>();
  return [
    ...wos
      .sort((a, b) => a.wo.number - b.wo.number)
      .map(({ wo, vendorName }) => ({
        key: `w${wo.id}`,
        kind: "work_order" as const,
        mapId: wo.pinMapId!,
        x: wo.pinX ?? 0.5,
        y: wo.pinY ?? 0.5,
        title: `#${wo.number} ${wo.title}`,
        href: `/work-orders/${wo.id}`,
        waiting: wo.vendorStatus === "completed",
        vendorId: wo.vendorId,
        vendorName,
        focusId: null,
        parent: null,
      })),
    ...items.map(({ f, wo, task }) => {
      const vendorId = wo?.vendorId ?? task?.vendorId ?? null;
      return {
        key: `f${f.id}`,
        kind: "focus" as const,
        mapId: f.pinMapId!,
        x: f.pinX ?? 0.5,
        y: f.pinY ?? 0.5,
        title: f.note || "See photo",
        href: wo ? `/work-orders/${wo.id}` : task ? `/maintenance/${task.id}` : "/map",
        waiting: !!f.vendorDoneAt,
        vendorId,
        vendorName: vendorId ? (names.get(vendorId) ?? null) : null,
        focusId: f.id,
        parent: wo ? `#${wo.number} ${wo.title}` : task ? `${task.title} (next visit)` : null,
      };
    }),
  ];
}

/** Every piece of equipment in service that has been pinned on a map. */
export async function assetPins(orgId: string): Promise<OpenPin[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(assets)
    .where(and(eq(assets.orgId, orgId), eq(assets.status, "active"), isNotNull(assets.pinMapId)))
    .orderBy(asc(assets.name));
  return rows.map((a) => ({
    key: `a${a.id}`,
    kind: "asset" as const,
    mapId: a.pinMapId!,
    x: a.pinX ?? 0.5,
    y: a.pinY ?? 0.5,
    title: a.name,
    href: `/assets/${a.id}`,
    waiting: false,
    vendorId: null,
    vendorName: null,
    focusId: null,
    parent: [a.category, [a.manufacturer, a.model].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
    label: a.mapLabel,
    icon: a.mapIcon,
    assetId: a.id,
  }));
}

/** Equipment in service that hasn't been pinned on any map. */
export async function unpinnedAssets(orgId: string): Promise<{ id: string; name: string }[]> {
  const db = await getDb();
  return db
    .select({ id: assets.id, name: assets.name })
    .from(assets)
    .where(and(eq(assets.orgId, orgId), eq(assets.status, "active"), isNull(assets.pinMapId)))
    .orderBy(asc(assets.name));
}
