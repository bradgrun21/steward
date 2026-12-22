import crypto from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { FocusItem, PmTask, SiteMap, Vendor, WorkOrder } from "@/db/schema";
import { ACTIVE_STATUSES } from "./constants";
import type { Pin } from "./maps";

const { vendors, workOrders, focusItems, pmTasks, siteMaps, organizations } = schema;

export type VisitLine = { n: number; focus: FocusItem };
export type VisitJob = { n: number; wo: WorkOrder; lines: VisitLine[] };
export type VisitUpcoming = { task: PmTask; lines: VisitLine[] };

/** The address of a vendor's visit list. */
export function visitLink(base: string, token: string): string {
  return `${base}/visit/${token}`;
}

/** Gives the vendor a visit-list link the first time one is needed. */
export async function ensureListToken(vendor: Vendor): Promise<string> {
  if (vendor.listToken) return vendor.listToken;
  const token = crypto.randomBytes(24).toString("base64url");
  const db = await getDb();
  // A timer and Send now can both reach the first reminder. Do not
  // invalidate the visit link already chosen by the other request.
  const sameVendor = and(eq(vendors.orgId, vendor.orgId), eq(vendors.id, vendor.id));
  const [created] = await db.update(vendors).set({ listToken: token })
    .where(and(sameVendor, isNull(vendors.listToken))).returning({ token: vendors.listToken });
  if (created?.token) return created.token;
  const [current] = await db.select({ token: vendors.listToken }).from(vendors).where(sameVendor);
  if (!current?.token) throw new Error("The vendor is no longer available.");
  return current.token;
}

export async function vendorByListToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const db = await getDb();
  const [row] = await db
    .select({ vendor: vendors, org: organizations })
    .from(vendors)
    .innerJoin(organizations, eq(organizations.id, vendors.orgId))
    .where(eq(vendors.listToken, token))
    .limit(1);
  return row ?? null;
}

/**
 * One vendor's to-do list: every open job that is with them, the focus items
 * on each, and what is collecting for their next recurring visit. Everything
 * is numbered once, and the same numbers are used for the pins on the maps.
 */
export async function loadVisit(vendor: Vendor) {
  const db = await getDb();
  const [wos, tasks] = await Promise.all([
    db
      .select()
      .from(workOrders)
      .where(
        and(
          eq(workOrders.orgId, vendor.orgId),
          eq(workOrders.vendorId, vendor.id),
          inArray(workOrders.status, ACTIVE_STATUSES),
          inArray(workOrders.vendorStatus, ["sent", "accepted", "completed"]),
          isNotNull(workOrders.vendorToken),
        ),
      )
      .orderBy(asc(workOrders.number)),
    db
      .select()
      .from(pmTasks)
      .where(and(eq(pmTasks.orgId, vendor.orgId), eq(pmTasks.vendorId, vendor.id), eq(pmTasks.active, true)))
      .orderBy(asc(pmTasks.nextDueDate)),
  ]);
  const [onJobs, waiting] = await Promise.all([
    wos.length
      ? db
          .select()
          .from(focusItems)
          .where(and(inArray(focusItems.workOrderId, wos.map((w) => w.id)), eq(focusItems.done, false)))
          .orderBy(asc(focusItems.createdAt))
      : Promise.resolve([] as FocusItem[]),
    tasks.length
      ? db
          .select()
          .from(focusItems)
          .where(and(inArray(focusItems.pmTaskId, tasks.map((t) => t.id)), isNull(focusItems.workOrderId), eq(focusItems.done, false)))
          .orderBy(asc(focusItems.createdAt))
      : Promise.resolve([] as FocusItem[]),
  ]);

  let n = 0;
  const jobs: VisitJob[] = wos.map((wo) => ({
    n: ++n,
    wo,
    lines: onJobs.filter((f) => f.workOrderId === wo.id).map((focus) => ({ n: ++n, focus })),
  }));
  const upcoming: VisitUpcoming[] = tasks
    .map((task) => ({ task, lines: waiting.filter((f) => f.pmTaskId === task.id).map((focus) => ({ n: ++n, focus })) }))
    .filter((u) => u.lines.length > 0);

  // pins, grouped by the map they sit on
  const byMap = new Map<string, Pin[]>();
  const add = (mapId: string | null, x: number | null, y: number | null, pin: Omit<Pin, "x" | "y">) => {
    if (!mapId || x === null || y === null) return;
    byMap.set(mapId, [...(byMap.get(mapId) ?? []), { ...pin, x, y }]);
  };
  for (const j of jobs) {
    add(j.wo.pinMapId, j.wo.pinX, j.wo.pinY, { n: j.n, title: j.wo.title, waiting: j.wo.vendorStatus === "completed" });
    for (const l of j.lines) add(l.focus.pinMapId, l.focus.pinX, l.focus.pinY, { n: l.n, title: l.focus.note || "See photo", waiting: !!l.focus.vendorDoneAt });
  }
  for (const u of upcoming)
    for (const l of u.lines) add(l.focus.pinMapId, l.focus.pinX, l.focus.pinY, { n: l.n, title: l.focus.note || "See photo", waiting: !!l.focus.vendorDoneAt });
  const mapRows: SiteMap[] = byMap.size
    ? await db.select().from(siteMaps).where(inArray(siteMaps.id, [...byMap.keys()])).orderBy(asc(siteMaps.name))
    : [];
  const maps = mapRows.map((map) => ({ map, pins: byMap.get(map.id) ?? [] }));

  // every picture this list is allowed to show
  const photos = new Set<string>([
    ...maps.map((m) => m.map.image),
    ...jobs.flatMap((j) => [...j.wo.photos, ...j.lines.flatMap((l) => l.focus.photos)]),
    ...upcoming.flatMap((u) => u.lines.flatMap((l) => l.focus.photos)),
  ]);
  const focusIds = new Set([...jobs.flatMap((j) => j.lines), ...upcoming.flatMap((u) => u.lines)].map((l) => l.focus.id));
  return { jobs, upcoming, maps, photos, focusIds, count: n };
}
