import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { FocusItem } from "@/db/schema";
import { ACTIVE_STATUSES } from "./constants";

const { focusItems, pmTasks, workOrders, workOrderEvents } = schema;

// A request that doesn't need its own trip ("weeds by the sign") can be put on
// a recurring visit. It becomes a focus item on that task, stays open and on
// hold, and closes when the focus item is checked off.

/** Puts work orders on a recurring task's next visit. Returns how many were added. */
export async function sendToVisit(orgId: string, userId: string, taskId: string, workOrderIds: string[]): Promise<{ added: number; task: string } | { error: string }> {
  const db = await getDb();
  const [task] = await db.select().from(pmTasks).where(and(eq(pmTasks.id, taskId), eq(pmTasks.orgId, orgId)));
  if (!task) return { error: "That recurring task no longer exists." };
  if (!workOrderIds.length) return { error: "Pick at least one work order." };
  const wos = await db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.orgId, orgId), inArray(workOrders.id, workOrderIds), inArray(workOrders.status, ACTIVE_STATUSES), isNull(workOrders.pmTaskId)));
  if (!wos.length) return { error: "Those work orders are closed or already part of a visit." };
  const already = new Set(
    (await db.select({ id: focusItems.sourceWorkOrderId }).from(focusItems).where(inArray(focusItems.sourceWorkOrderId, wos.map((w) => w.id)))).map((r) => r.id),
  );
  // if this round's work order is already open, the items belong on it
  const [open] = await db
    .select({ id: workOrders.id })
    .from(workOrders)
    .where(and(eq(workOrders.pmTaskId, task.id), inArray(workOrders.status, ACTIVE_STATUSES)))
    .limit(1);
  let added = 0;
  for (const wo of wos) {
    if (already.has(wo.id)) continue;
    const who = wo.reporterName ? ` (asked by ${wo.reporterName})` : "";
    const note = [`${wo.title}${who}`, wo.description].filter(Boolean).join("\n").slice(0, 1000);
    await db.insert(focusItems).values({
      orgId,
      pmTaskId: task.id,
      workOrderId: open?.id ?? null,
      sourceWorkOrderId: wo.id,
      note,
      photos: wo.photos.slice(0, 6),
      pinMapId: wo.pinMapId,
      pinX: wo.pinMapId ? wo.pinX : null,
      pinY: wo.pinMapId ? wo.pinY : null,
      createdById: userId,
    });
    await db.update(workOrders).set({ status: "on_hold" }).where(eq(workOrders.id, wo.id));
    await db.insert(workOrderEvents).values({ orgId, workOrderId: wo.id, userId, type: "status", body: `Put on the next “${task.title}” visit. It closes when that item is checked off.` });
    added++;
  }
  if (!added) return { error: "Those work orders are already on a visit." };
  return { added, task: task.title };
}

/** The visit a work order is waiting on, if any. */
export async function visitFor(workOrderId: string) {
  const db = await getDb();
  const [row] = await db
    .select({ focus: focusItems, task: { id: pmTasks.id, title: pmTasks.title, nextDueDate: pmTasks.nextDueDate } })
    .from(focusItems)
    .innerJoin(pmTasks, eq(pmTasks.id, focusItems.pmTaskId))
    .where(eq(focusItems.sourceWorkOrderId, workOrderId))
    .limit(1);
  return row ?? null;
}

async function taskTitle(item: FocusItem): Promise<string> {
  if (!item.pmTaskId) return "recurring";
  const db = await getDb();
  const [t] = await db.select({ title: pmTasks.title }).from(pmTasks).where(eq(pmTasks.id, item.pmTaskId));
  return t?.title ?? "recurring";
}

/** A focus item was checked or unchecked: the request it came from follows. */
export async function focusToggled(item: FocusItem, done: boolean, userId: string | null) {
  if (!item.sourceWorkOrderId) return;
  const db = await getDb();
  const [wo] = await db.select().from(workOrders).where(eq(workOrders.id, item.sourceWorkOrderId));
  if (!wo || wo.status === "cancelled") return;
  const title = await taskTitle(item);
  if (done && wo.status !== "done") {
    await db.update(workOrders).set({ status: "done", completedAt: new Date() }).where(eq(workOrders.id, wo.id));
    await db.insert(workOrderEvents).values({ orgId: wo.orgId, workOrderId: wo.id, userId, type: "status", body: `Done on the “${title}” visit` });
  } else if (!done && wo.status === "done") {
    await db.update(workOrders).set({ status: "on_hold", completedAt: null }).where(eq(workOrders.id, wo.id));
    await db.insert(workOrderEvents).values({ orgId: wo.orgId, workOrderId: wo.id, userId, type: "status", body: `Unchecked on the “${title}” visit, so this is waiting again` });
  }
}

/** A focus item was removed: the request it came from stands on its own again. */
export async function focusRemoved(item: FocusItem, userId: string | null) {
  if (!item.sourceWorkOrderId) return;
  const db = await getDb();
  const [wo] = await db.select().from(workOrders).where(eq(workOrders.id, item.sourceWorkOrderId));
  if (!wo || !ACTIVE_STATUSES.includes(wo.status)) return;
  await db.update(workOrders).set({ status: "open" }).where(eq(workOrders.id, wo.id));
  await db.insert(workOrderEvents).values({ orgId: wo.orgId, workOrderId: wo.id, userId, type: "status", body: `Taken off the “${await taskTitle(item)}” visit` });
}

/** A request was closed on its own page: its line on the visit follows. */
export async function requestClosed(workOrderId: string, status: "done" | "cancelled") {
  const db = await getDb();
  if (status === "done") await db.update(focusItems).set({ done: true }).where(eq(focusItems.sourceWorkOrderId, workOrderId));
  else await db.delete(focusItems).where(and(eq(focusItems.sourceWorkOrderId, workOrderId), eq(focusItems.done, false)));
}
