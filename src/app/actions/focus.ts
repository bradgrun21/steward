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
  const { org } = await requireSession();
  const db = await getDb();
  const [item] = await db.select().from(focusItems).where(and(eq(focusItems.id, id), eq(focusItems.orgId, org.id)));
  if (!item) return { error: "That item no longer exists." };
  await db.update(focusItems).set({ done: !item.done }).where(eq(focusItems.id, item.id));
  revalidatePath("/", "layout");
  return undefined;
}

export async function removeFocus(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireSession();
  const db = await getDb();
  await db.delete(focusItems).where(and(eq(focusItems.id, id), eq(focusItems.orgId, org.id)));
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
  const emailed = await sendReminder(org, row.wo, row.vendor, await baseUrl(), user.id);
  revalidatePath("/", "layout");
  return emailed ? { ok: `Emailed to ${row.vendor.name}` } : { error: "It couldn't be emailed. Copy the vendor link and send it yourself." };
}
