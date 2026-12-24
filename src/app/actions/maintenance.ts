"use server";

import { workLocations } from "@/lib/work-locations";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { ACTIVE_STATUSES, INTERVAL_UNITS } from "@/lib/constants";
import { isValidDate } from "@/lib/dates";
import { cents, int, oneOf, optional, str, type ActionState, stillOn } from "@/lib/form";
import { dollars } from "@/lib/money";
import { ownedId } from "@/lib/queries";
import { parseReminder } from "@/lib/reminders";
import { readPhoto, saveDocument, type StoredFile } from "@/lib/uploads";
import { aiConfigured } from "@/lib/nameplate";
import { readReportSoon } from "@/lib/report-reader";
import { requestClosed } from "@/lib/visit-requests";
import { checkBill } from "@/lib/watchdog";
import { advanceSchedule, closeBlocker, createWorkOrder, rollFocusItems } from "@/lib/work-orders";

const { pmTasks, assets, users, workOrders, vendors, documents, workOrderEvents } = schema;

export async function saveTask(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("maintenance", "compliance");
  const title = str(fd, "title", 200);
  if (!title) return { error: "Give the task a title." };
  const intervalValue = int(fd, "intervalValue");
  if (!intervalValue || intervalValue > 1000) return { error: "Enter how often the task repeats." };
  const nextDueDate = str(fd, "nextDueDate");
  if (!isValidDate(nextDueDate)) return { error: "Enter the next due date." };

  const assetId = await ownedId(assets, org.id, str(fd, "assetId"));
  const db = await getDb();
  const selection = await workLocations(db, org.id, fd);
  if (!selection.ids) return { error: selection.error };
  let locationId: string | null = selection.ids[0] ?? null;
  if (assetId && !locationId) {
    const [a] = await db.select({ locationId: assets.locationId }).from(assets).where(eq(assets.id, assetId));
    locationId = a?.locationId ?? null;
  }
  const vendorText = str(fd, "vendorId");
  const [vendor] = /^[0-9a-f-]{36}$/.test(vendorText)
    ? await db.select({ id: vendors.id }).from(vendors).where(and(eq(vendors.id, vendorText), eq(vendors.orgId, org.id)))
    : [];
  const picked = fd.getAll("moreAssetIds").filter((v): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v)).slice(0, 200);
  const mine = picked.length ? await db.select({ id: assets.id }).from(assets).where(and(eq(assets.orgId, org.id), inArray(assets.id, picked))) : [];
  const values = {
    title,
    moreAssetIds: mine.map((a) => a.id).filter((x) => x !== assetId),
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
    const updated = await db.transaction(async tx => {
      const saved = await tx.update(pmTasks).set(values)
        .where(and(eq(pmTasks.id, id), eq(pmTasks.orgId, org.id)))
        .returning({ id: pmTasks.id });
      if (saved.length && selection.ids.length > 1) {
        await tx.insert(pmTasks).values(selection.ids.slice(1).map(target => ({
          ...values, orgId: org.id, locationId: target,
        })));
      }
      return saved;
    });
    if (!updated.length) return { error: "That task no longer exists." };
  } else {
    const targets = selection.ids.length ? selection.ids : [locationId];
    await db.insert(pmTasks).values(targets.map(target => ({
      ...values, ...photo, orgId: org.id, locationId: target,
    })));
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

const MAX_FILES = 10;

/**
 * Inspection reports, invoices and other files added from the recurring work
 * screen. They are kept on the work order for that visit (the open one, an
 * earlier one, or a new one made here), so they show in both places.
 */
export async function addTaskFiles(taskId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireTab("maintenance", "compliance");
  const db = await getDb();
  const [t] = await db
    .select()
    .from(pmTasks)
    .where(and(eq(pmTasks.id, taskId), eq(pmTasks.orgId, org.id)));
  if (!t) return { error: "That no longer exists." };

  const kind = oneOf(fd, "kind", ["invoice", "report", "other"] as const, "report");
  const invoiceDate = str(fd, "invoiceDate");
  if (invoiceDate && !isValidDate(invoiceDate)) return { error: "The invoice date isn't valid." };
  const exact = kind === "invoice" ? cents(fd, "amount") : null;
  if (kind === "invoice" && str(fd, "amount") && exact === null) return { error: "The amount isn't a valid number." };
  const chosen = fd.getAll("file").filter((f) => f instanceof File && f.size > 0);
  if (chosen.length > MAX_FILES) return { error: `Up to ${MAX_FILES} files at a time.` };
  if (!chosen.length && !(kind === "invoice" && exact !== null)) return { error: "Choose at least one file." };
  // save the files before touching any records, so a bad file changes nothing
  const files: StoredFile[] = [];
  try {
    for (const f of chosen) {
      const saved = await saveDocument(org.id, f);
      if (saved) files.push(saved);
    }
  } catch (e) {
    return { error: (e as Error).message };
  }

  const visit = str(fd, "visit", 40);
  let [wo] = /^[0-9a-f-]{36}$/.test(visit)
    ? await db
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.id, visit), eq(workOrders.orgId, org.id), eq(workOrders.pmTaskId, t.id)))
    : [];
  if (!wo) {
    // no address is passed on purpose: filing paperwork must never send a vendor out
    const made = await createWorkOrder({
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
    });
    [wo] = await db.update(workOrders).set({ vendorId: t.vendorId }).where(eq(workOrders.id, made.id)).returning();
  }

  if (files.length) {
    await db.insert(documents).values(files.map((f) => ({ orgId: org.id, workOrderId: wo.id, kind, ...f, uploadedById: user.id })));
  }
  if (kind === "invoice") {
    await db
      .update(workOrders)
      .set({
        invoiceAmount: exact === null ? wo.invoiceAmount : Math.round(exact / 100),
        invoiceCents: exact ?? wo.invoiceCents,
        invoiceNumber: optional(fd, "invoiceNumber", 60) ?? wo.invoiceNumber,
        invoiceDate: invoiceDate || wo.invoiceDate,
      })
      .where(eq(workOrders.id, wo.id));
  }
  const names = files.map((f) => f.filename).join(", ");
  await db.insert(workOrderEvents).values({
    orgId: org.id,
    workOrderId: wo.id,
    userId: user.id,
    type: "comment",
    body:
      kind === "invoice"
        ? `Recorded an invoice${exact !== null ? ` for ${dollars(exact)}` : ""}${names ? ` (${names})` : ""}`
        : `Attached ${kind === "report" ? (files.length === 1 ? "an inspection report" : `${files.length} inspection report files`) : files.length === 1 ? "a file" : `${files.length} files`}: ${names}`,
  });
  if (kind === "invoice") await checkBill(org.id, wo.id);
  // after the visit is closed below, so the reading is compared with the new schedule
  const readLater = kind === "report" && files[0] ? files[0].storedName : null;

  let closed = "";
  if (fd.get("finished") === "on" && ACTIVE_STATUSES.includes(wo.status)) {
    const blocker = await closeBlocker(wo);
    if (blocker) closed = " The visit is still open: the inspection report has to be attached before it can close.";
    else {
      await db.update(workOrders).set({ status: "done", completedAt: new Date() }).where(eq(workOrders.id, wo.id));
      await db.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, userId: user.id, type: "status", body: "Status changed to Done" });
      await advanceSchedule(org, t.id);
      await rollFocusItems(org.id, wo.id, user.id);
      await requestClosed(wo.id, "done");
      closed = " The visit is marked done and the next due date has moved forward.";
    }
  }
  if (readLater) readReportSoon(org.id, wo.id, readLater);
  revalidatePath("/", "layout");
  return { ok: `Saved on work order #${wo.number}.${closed}${readLater && aiConfigured() ? " Steward is reading the report and will leave a note if anything needs you." : ""}` };
}
