import { and, asc, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ACTIVE_STATUSES } from "./constants";
import { isUuid } from "./asset-lookup";
import { listMaps } from "./maps";
import { locationOptions } from "./queries";
import type { TriageJob } from "./triage-rules";

const { walkthroughs, walkthroughItems, workOrders, pmTasks } = schema;

/** Recurring tasks done by a vendor: the visits a walkthrough item can be added to. */
export async function visitOptions(orgId: string) {
  const db = await getDb();
  return db
    .select({ id: pmTasks.id, title: pmTasks.title })
    .from(pmTasks)
    .where(and(eq(pmTasks.orgId, orgId), eq(pmTasks.active, true), isNotNull(pmTasks.vendorId)))
    .orderBy(asc(pmTasks.title));
}

/** Match the two-week window used by likelyDuplicate. Call only for viewers of Work orders. */
export async function openWalkJobs(orgId: string): Promise<TriageJob[]> {
  const db = await getDb();
  return db.select({ id: workOrders.id, number: workOrders.number, title: workOrders.title,
    description: workOrders.description, locationId: workOrders.locationId, createdAt: workOrders.createdAt })
    .from(workOrders)
    .where(and(eq(workOrders.orgId, orgId), inArray(workOrders.status, ACTIVE_STATUSES),
      gte(workOrders.createdAt, new Date(Date.now() - 14 * 86400000))))
    .orderBy(desc(workOrders.createdAt));
}

/** One walkthrough with its items, room labels and linked work orders. */
export async function loadWalkthrough(orgId: string, id: string) {
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [walk] = await db
    .select()
    .from(walkthroughs)
    .where(and(eq(walkthroughs.id, id), eq(walkthroughs.orgId, orgId)));
  if (!walk) return null;
  const [items, locs, visits, maps] = await Promise.all([
    db.select().from(walkthroughItems).where(and(eq(walkthroughItems.orgId, orgId), eq(walkthroughItems.walkthroughId, walk.id))).orderBy(asc(walkthroughItems.createdAt)),
    locationOptions(orgId),
    visitOptions(orgId),
    listMaps(orgId),
  ]);
  const woIds = items.map((i) => i.workOrderId).filter((x): x is string => !!x);
  const wos = woIds.length
    ? await db
        .select({ id: workOrders.id, number: workOrders.number, title: workOrders.title, status: workOrders.status,
          priority: workOrders.priority, assignedToId: workOrders.assignedToId, dueDate: workOrders.dueDate, category: workOrders.category })
        .from(workOrders)
        .where(and(eq(workOrders.orgId, orgId), inArray(workOrders.id, woIds)))
    : [];
  // rooms of this walkthrough's building first, then everything else
  const rooms = [...locs].sort(
    (a, b) => Number(b.id === walk.siteId || b.parentId === walk.siteId) - Number(a.id === walk.siteId || a.parentId === walk.siteId),
  );
  return {
    walk,
    items,
    rooms,
    visits,
    maps,
    roomLabel: new Map(locs.map((l) => [l.id, l.label])),
    workOrder: new Map(wos.map((w) => [w.id, w])),
  };
}
