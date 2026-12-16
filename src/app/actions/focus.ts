"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { optional, type ActionState } from "@/lib/form";
import { parsePin } from "@/lib/maps";
import { sendReminder } from "@/lib/reminders";
import { savePhotos } from "@/lib/uploads";
import { focusRemoved, focusToggled, sendToVisit } from "@/lib/visit-requests";

const { focusItems, pmTasks, workOrders, vendors } = schema;

const UUID = /^[0-9a-f-]{36}$/;

/** Adds a focus item to a recurring task or straight to a work order. */
export async function addFocus(target: "task" | "workOrder", id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireSession();
  if (!UUID.test(id)) return { error: "Not found." };
  const db = await getDb();
  let pmTaskId: string | null = null;
  let workOrderId: string | null = null;
  if (target === "task") {
    const [task] = await db.select().from(pmTasks).where(and(eq(pmTasks.id, id), eq(pmTasks.orgId, org.id)));
    if (!task) return { error: "That task no longer exists." };
    pmTaskId = task.id;
    // if this round's work order is already open, the item belongs on it
    const [open] = await db
      .select({ id: workOrders.id })
      .from(workOrders)
      .where(and(eq(workOrders.pmTaskId, task.id), inArray(workOrders.status, ACTIVE_STATUSES)))
      .limit(1);
    workOrderId = open?.id ?? null;
  } else {
    const [wo] = await db.select().from(workOrders).where(and(eq(workOrders.id, id), eq(workOrders.orgId, org.id)));
    if (!wo) return { error: "That work order no longer exists." };
    workOrderId = wo.id;
    pmTaskId = wo.pmTaskId;
  }
  const note = optional(fd, "note", 1000);
  let photos: string[];
  try {
    photos = await savePhotos(org.id, fd.getAll("photos"), 6);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!note && !photos.length) return { error: "Add a note or a photo." };
  const pin = await parsePin(org.id, fd);
  await db.insert(focusItems).values({ orgId: org.id, pmTaskId, workOrderId, note, photos, createdById: user.id, ...(pin ?? {}) });
  revalidatePath("/", "layout");
  return { ok: workOrderId && target === "task" ? "Added to the open work order" : "Added" };
}

export async function toggleFocus(id: string, _prev: ActionState): Promise<ActionState> {
  const { org, user } = await requireSession();
  const db = await getDb();
  const [item] = await db.select().from(focusItems).where(and(eq(focusItems.id, id), eq(focusItems.orgId, org.id)));
  if (!item) return { error: "That item no longer exists." };
  await db.update(focusItems).set({ done: !item.done }).where(eq(focusItems.id, item.id));
  await focusToggled(item, !item.done, user.id);
  revalidatePath("/", "layout");
  return undefined;
}

export async function removeFocus(id: string, _prev: ActionState): Promise<ActionState> {
  const { org, user } = await requireSession();
  const db = await getDb();
  const [gone] = await db.delete(focusItems).where(and(eq(focusItems.id, id), eq(focusItems.orgId, org.id))).returning();
  if (gone && !gone.done) await focusRemoved(gone, user.id);
  revalidatePath("/", "layout");
  return undefined;
}

/** Sends the vendor the summary now instead of waiting for the reminder day. */
export async function remindNow(workOrderId: string, _prev: ActionState): Promise<ActionState> {
  const { org, user } = await requireSession();
  const db = await getDb();
  const [row] = await db
    .select({ wo: workOrders, vendor: vendors })
    .from(workOrders)
    .innerJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(and(eq(workOrders.id, workOrderId), eq(workOrders.orgId, org.id)));
  if (!row || !row.wo.vendorToken) return { error: "Send this work order to a vendor first." };
  const sent = await sendReminder(org, row.wo, row.vendor, await baseUrl(), user.id);
  revalidatePath("/", "layout");
  return sent ? { ok: `Sent to ${row.vendor.name}` } : { error: "It couldn't be sent. Copy the vendor link and send it yourself." };
}

/** Puts one or more work orders on a recurring task's next visit. */
export async function addToVisit(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireSession();
  const taskId = String(fd.get("taskId") ?? "");
  if (!UUID.test(taskId)) return { error: "Pick which recurring visit to add to." };
  const ids = [...new Set(fd.getAll("wo").map(String).filter((v) => UUID.test(v)))].slice(0, 100);
  const result = await sendToVisit(org.id, user.id, taskId, ids);
  if ("error" in result) return result;
  revalidatePath("/", "layout");
  return { ok: `${result.added === 1 ? "Added" : `${result.added} added`} to the next “${result.task}” visit` };
}

/** Takes a work order back off the visit it was waiting on. */
export async function takeBackFromVisit(workOrderId: string, _prev: ActionState): Promise<ActionState> {
  const { org, user } = await requireSession();
  if (!UUID.test(workOrderId)) return { error: "Not found." };
  const db = await getDb();
  const gone = await db.delete(focusItems).where(and(eq(focusItems.sourceWorkOrderId, workOrderId), eq(focusItems.orgId, org.id), eq(focusItems.done, false))).returning();
  for (const g of gone) await focusRemoved(g, user.id);
  revalidatePath("/", "layout");
  return gone.length ? { ok: "Taken off the visit" } : { error: "It isn't waiting on a visit." };
}
