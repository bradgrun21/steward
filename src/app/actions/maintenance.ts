"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { ACTIVE_STATUSES, INTERVAL_UNITS } from "@/lib/constants";
import { isValidDate } from "@/lib/dates";
import { int, oneOf, optional, str, type ActionState, stillOn } from "@/lib/form";
import { ownedId } from "@/lib/queries";
import { parseReminder } from "@/lib/reminders";
import { readPhoto } from "@/lib/uploads";
import { createWorkOrder } from "@/lib/work-orders";

const { pmTasks, assets, locations, users, workOrders, vendors } = schema;

export async function saveTask(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("maintenance", "compliance");
  const title = str(fd, "title", 200);
  if (!title) return { error: "Give the task a title." };
  const intervalValue = int(fd, "intervalValue");
  if (!intervalValue || intervalValue > 1000) return { error: "Enter how often the task repeats." };
  const nextDueDate = str(fd, "nextDueDate");
  if (!isValidDate(nextDueDate)) return { error: "Enter the next due date." };

  const assetId = await ownedId(assets, org.id, str(fd, "assetId"));
  let locationId = await ownedId(locations, org.id, str(fd, "locationId"));
  const db = await getDb();
  if (assetId && !locationId) {
    const [a] = await db.select({ locationId: assets.locationId }).from(assets).where(eq(assets.id, assetId));
    locationId = a?.locationId ?? null;
  }
  const vendorText = str(fd, "vendorId");
  const [vendor] = /^[0-9a-f-]{36}$/.test(vendorText)
    ? await db.select({ id: vendors.id }).from(vendors).where(and(eq(vendors.id, vendorText), eq(vendors.orgId, org.id)))
    : [];
  const values = {
    title,
    vendorId: vendor?.id ?? null,
    reminderDays: parseReminder(str(fd, "reminderDays")),
    instructions: optional(fd, "instructions"),
    assetId,
    locationId,
    assignedToId: await ownedId(users, org.id, str(fd, "assignedToId")),
    category: optional(fd, "category", 60),
    compliance: fd.get("compliance") === "on",
    authority: optional(fd, "authority", 120),
    requiresDocument: fd.get("requiresDocument") === "on",
    intervalValue,
    intervalUnit: oneOf(fd, "intervalUnit", INTERVAL_UNITS, "month"),
    nextDueDate,
    leadDays: Math.min(int(fd, "leadDays") ?? 7, 365),
    active: stillOn(fd, "active"),
  };
  // the sticker or certificate photo this task was set up from
  const sticker = str(fd, "stickerPhoto", 60);
  const photo = /^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(sticker) && (await readPhoto(org.id, sticker)) ? { photo: sticker } : {};
  if (id) {
    const updated = await db
      .update(pmTasks)
      .set(values)
      .where(and(eq(pmTasks.id, id), eq(pmTasks.orgId, org.id)))
      .returning({ id: pmTasks.id });
    if (!updated.length) return { error: "That task no longer exists." };
  } else {
    await db.insert(pmTasks).values({ ...values, ...photo, orgId: org.id });
  }
  revalidatePath("/", "layout");
  redirect(values.compliance ? "/upkeep?show=code" : "/upkeep");
}

/** Opens the work order for a scheduled task today instead of waiting for its due date. */
export async function openTaskNow(id: string, _prev: ActionState): Promise<ActionState> {
  const { org, user } = await requireTab("maintenance", "compliance");
  const db = await getDb();
  const [t] = await db
    .select()
    .from(pmTasks)
    .where(and(eq(pmTasks.id, id), eq(pmTasks.orgId, org.id)));
  if (!t) return { error: "That task no longer exists." };
  const [open] = await db
    .select({ id: workOrders.id })
    .from(workOrders)
    .where(and(eq(workOrders.pmTaskId, t.id), inArray(workOrders.status, ACTIVE_STATUSES)))
    .limit(1);
  let woId = open?.id;
  if (!woId) {
    const wo = await createWorkOrder({
      orgId: org.id,
      title: t.title,
      description: t.instructions,
      source: "pm",
      pmTaskId: t.id,
      assetId: t.assetId,
      locationId: t.locationId,
      assignedToId: t.assignedToId ?? user.id,
      dueDate: t.nextDueDate,
      category: t.category,
      base: await baseUrl(),
    });
    woId = wo.id;
  }
  revalidatePath("/", "layout");
  redirect(`/work-orders/${woId}`);
}

export async function deleteTask(id: string) {
  const { org } = await requireTab("maintenance", "compliance");
  const db = await getDb();
  await db.delete(pmTasks).where(and(eq(pmTasks.id, id), eq(pmTasks.orgId, org.id)));
  revalidatePath("/", "layout");
  redirect("/upkeep");
}
