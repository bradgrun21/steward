import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { isUuid } from "./asset-lookup";
import { locationOptions } from "./queries";

const { walkthroughs, walkthroughItems, workOrders } = schema;

/** One walkthrough with its items, room labels and linked work orders. */
export async function loadWalkthrough(orgId: string, id: string) {
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [walk] = await db
    .select()
    .from(walkthroughs)
    .where(and(eq(walkthroughs.id, id), eq(walkthroughs.orgId, orgId)));
  if (!walk) return null;
  const [items, locs] = await Promise.all([
    db.select().from(walkthroughItems).where(eq(walkthroughItems.walkthroughId, walk.id)).orderBy(asc(walkthroughItems.createdAt)),
    locationOptions(orgId),
  ]);
  const woIds = items.map((i) => i.workOrderId).filter((x): x is string => !!x);
  const wos = woIds.length
    ? await db
        .select({ id: workOrders.id, number: workOrders.number, title: workOrders.title, status: workOrders.status })
        .from(workOrders)
        .where(inArray(workOrders.id, woIds))
    : [];
  // rooms of this walkthrough's building first, then everything else
  const rooms = [...locs].sort(
    (a, b) => Number(b.id === walk.siteId || b.parentId === walk.siteId) - Number(a.id === walk.siteId || a.parentId === walk.siteId),
  );
  return {
    walk,
    items,
    rooms,
    roomLabel: new Map(locs.map((l) => [l.id, l.label])),
    workOrder: new Map(wos.map((w) => [w.id, w])),
  };
}
