"use server";

import { workLocations } from "@/lib/work-locations";

import { sendDoneText } from "@/lib/done-text";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { PRIORITIES, PRIORITY_LABEL, STATUSES, STATUS_LABEL } from "@/lib/constants";
import { isValidDate } from "@/lib/dates";
import { oneOf, optional, str, type ActionState } from "@/lib/form";
import { parsePin } from "@/lib/maps";
import { ownedId } from "@/lib/queries";
import { parseReminder } from "@/lib/reminders";
import { savePhotos } from "@/lib/uploads";
import { requestClosed } from "@/lib/visit-requests";
import { advanceSchedule, closeBlocker, createWorkOrder, insertWorkOrders, routeWorkOrder, rollFocusItems } from "@/lib/work-orders";

const { workOrders, workOrderEvents, assets, locations, users } = schema;

async function loadOwned(orgId: string, id: string) {
  const db = await getDb();
  const [wo] = await db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.id, id), eq(workOrders.orgId, orgId)));
  return wo;
}

export async function createWorkOrderAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user, org } = await requireTab("work-orders");
  const title = str(fd, "title", 200);
  if (!title) return { error: "Give the work order a short title." };
  const due = str(fd, "dueDate");
  if (due && !isValidDate(due)) return { error: "The due date isn't a valid date." };

  const assetId = await ownedId(assets, org.id, str(fd, "assetId"));
  const db = await getDb();
  const selection = await workLocations(db, org.id, fd);
  if (!selection.ids) return { error: selection.error };
  let locationId: string | null = selection.ids[0] ?? null;
  if (assetId && !locationId) {
    const [a] = await db.select({ locationId: assets.locationId }).from(assets).where(eq(assets.id, assetId));
    locationId = a?.locationId ?? null;
  }
  let photos: string[];
  try {
    photos = await savePhotos(org.id, fd.getAll("photos"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  const input = {
    orgId: org.id,
    title,
    description: optional(fd, "description"),
    priority: oneOf(fd, "priority", PRIORITIES, "normal"),
    source: "staff" as const,
    assetId,
    locationId,
    assignedToId: await ownedId(users, org.id, str(fd, "assignedToId")),
    createdById: user.id,
    dueDate: due || null,
    photos,
    category: optional(fd, "category", 60),
  };
  const base = await baseUrl();
  if (selection.ids.length > 1) {
    const rows = selection.ids.map(target => ({ ...input, locationId: target }));
    const orders = await db.transaction(tx => insertWorkOrders(tx, org, user.role === "admin", rows));
    for (const order of orders) {
      try {
        await routeWorkOrder(org, order, base);
      } catch (error) {
        console.error("Work order routing failed", order.id, error);
      }
    }
    revalidatePath("/", "layout");
    redirect("/work-orders");
  }
  const wo = await createWorkOrder({ ...input, base });
  const pin = await parsePin(org.id, fd);
  if (pin?.pinMapId) {
    await db.update(workOrders).set(pin).where(eq(workOrders.id, wo.id));
  }
  revalidatePath("/", "layout");
  redirect(`/work-orders/${wo.id}`);
}

export async function updateWorkOrder(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user, org } = await requireTab("work-orders");
  const wo = await loadOwned(org.id, id);
  if (!wo) return { error: "That work order no longer exists." };
  const db = await getDb();

  const quick=fd.get("myDay")==="1";
  if(quick && (wo.assignedToId!==user.id || !["open","in_progress"].includes(wo.status) ||
    !["approved","not_required"].includes(wo.approvalStatus) || wo.vendorId || fd.get("status")!=="done"))
    return {error:"Open this work order to review its current status."};
  const status = oneOf(fd, "status", STATUSES, wo.status);
  const priority = quick?wo.priority:oneOf(fd, "priority", PRIORITIES, wo.priority);
  const assignedToId = quick?wo.assignedToId:await ownedId(users, org.id, str(fd, "assignedToId"));
  const due = quick?wo.dueDate:str(fd, "dueDate");
  if (due && !isValidDate(due)) return { error: "The due date isn't a valid date." };

  // what the job is and where: sent only by the work order's own page
  const about: { invoiceMultipleLocations?: boolean; title?: string; description?: string | null; assetId?: string | null; locationId?: string | null } = {};
  if (fd.has("title")) {
    const title = str(fd, "title", 200);
    if (!title) return { error: "Give the work order a title." };
    about.title = title;
    about.description = optional(fd, "description", 5000);
  }
  let extraLocations: string[] = [];
  if (!quick && fd.has("assetId")) {
    about.assetId = await ownedId(assets, org.id, str(fd, "assetId"));
    const selection = await workLocations(db, org.id, fd);
    if (!selection.ids) return { error: selection.error };
    about.locationId = selection.ids[0] ?? null;
    extraLocations = selection.ids.slice(1);
    // a unit chosen with no location takes the unit's own
    if (about.locationId && wo.invoiceMultipleLocations) about.invoiceMultipleLocations = false;
    if (about.assetId && !about.locationId && !wo.invoiceMultipleLocations) {
      const [a] = await db.select({ locationId: assets.locationId }).from(assets).where(eq(assets.id, about.assetId));
      about.locationId = a?.locationId ?? null;
    }
  }

  const events: { type: "status" | "assigned"; body: string }[] = [];
  if (about.title !== undefined && about.title !== wo.title) events.push({ type: "status", body: `Title changed to “${about.title}”` });
  if (about.description !== undefined && (about.description ?? "") !== (wo.description ?? "")) events.push({ type: "status", body: "Details edited" });
  if (about.assetId !== undefined && about.assetId !== wo.assetId) {
    const [a] = about.assetId ? await db.select({ name: assets.name }).from(assets).where(eq(assets.id, about.assetId)) : [];
    events.push({ type: "status", body: a ? `Unit set to ${a.name}` : "Unit removed" });
  }
  if (about.locationId !== undefined && about.locationId !== wo.locationId) {
    const [l] = about.locationId ? await db.select({ name: locations.name }).from(locations).where(eq(locations.id, about.locationId)) : [];
    events.push({ type: "status", body: l ? `Location set to ${l.name}` : "Location removed" });
  }
  if (status !== wo.status) events.push({ type: "status", body: `Status changed to ${STATUS_LABEL[status]}` });
  if (priority !== wo.priority) events.push({ type: "status", body: `Priority changed to ${PRIORITY_LABEL[priority]}` });
  if (assignedToId !== wo.assignedToId) {
    let who = "nobody";
    if (assignedToId) {
      const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, assignedToId));
      who = u?.name ?? who;
    }
    events.push({ type: "assigned", body: `Assigned to ${who}` });
  }

  const finishing = status === "done" && wo.status !== "done";
  if (finishing) {
    const blocker = await closeBlocker(wo);
    if (blocker) return { error: blocker };
  }
  const copies = await db.transaction(async tx => {
    const changed=await tx
      .update(workOrders)
      .set(quick?{status,completedAt:new Date()}:{
        ...about,
        status,
        priority,
        assignedToId,
        dueDate: due || null,
        category: optional(fd, "category", 60),
        ...(fd.has("reminderDays")
          ? {
              reminderDays: parseReminder(str(fd, "reminderDays")),
              // changing the setting or the date arms the reminder again
              ...(parseReminder(str(fd, "reminderDays")) !== wo.reminderDays || (due || null) !== wo.dueDate ? { reminderSentAt: null } : {}),
            }
          : {}),
        completedAt: status === "done" ? (wo.completedAt ?? new Date()) : null,
      })
      .where(and(eq(workOrders.id, wo.id),eq(workOrders.orgId,org.id),
        quick?and(eq(workOrders.assignedToId,user.id),eq(workOrders.status,wo.status),eq(workOrders.approvalStatus,wo.approvalStatus),isNull(workOrders.vendorId)):undefined))
      .returning();
    if (!changed.length) return null;
    if (events.length) {
      await tx
        .insert(workOrderEvents)
        .values(events.map((e) => ({ ...e, orgId: org.id, workOrderId: wo.id, userId: user.id })));
    }
    const saved = changed[0];
    return insertWorkOrders(tx, org, user.role === "admin", extraLocations.map(locationId => ({
      title: saved.title, description: saved.description, priority: saved.priority,
      assignedToId: saved.assignedToId, dueDate: saved.dueDate, category: saved.category,
      reminderDays: saved.reminderDays, createdById: user.id, source: "staff", locationId,
    })));
  });
  if (!copies) return { error: "Assignment changed. Refresh My Day." };
  if (copies.length) {
    const base = await baseUrl();
    for (const order of copies) {
      try {
        await routeWorkOrder(org, order, base);
      } catch (error) {
        console.error("Work order routing failed", order.id, error);
      }
    }
  }
  if (finishing && wo.pmTaskId) await advanceSchedule(org, wo.pmTaskId);
  let moved = 0;
  if ((status === "done" || status === "cancelled") && status !== wo.status) {
    moved = await rollFocusItems(org.id, wo.id, user.id);
    await requestClosed(wo.id, status);
  }
  let texted = "";
  if (!quick && finishing && fd.get("textReporter") === "on") {
    const sent = await sendDoneText(org, { ...wo, ...about }, user.id);
    if (sent) {
      await db.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, userId: user.id, type: "comment", body: sent.ok ? `Texted ${sent.to} that the work is done` : `Could not text ${sent.to} that the work is done: ${sent.reason}` });
      texted = sent.ok ? ` ${sent.to} was texted that it's done.` : ` The text to ${sent.to} didn't go through: ${sent.reason}`;
    }
  }
  revalidatePath("/", "layout");
  if (copies.length) redirect("/work-orders");
  return { ok: (moved ? `Saved. ${moved} unchecked focus item${moved === 1 ? "" : "s"} moved to the next visit.` : "Saved.") + texted };
}

export async function addComment(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user, org } = await requireTab("work-orders");
  const wo = await loadOwned(org.id, id);
  if (!wo) return { error: "That work order no longer exists." };
  if(fd.has("myDay")&&wo.assignedToId!==user.id)return {error:"Assignment changed. Refresh My Day."};
  const body = str(fd, "body", 4000);
  let photos: string[];
  try {
    photos = await savePhotos(org.id, fd.getAll("photos"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!body && photos.length === 0) return { error: "Write a note or add a photo." };
  const db = await getDb();
  if (photos.length) {
    await db
      .update(workOrders)
      .set({ photos: [...wo.photos, ...photos] })
      .where(eq(workOrders.id, wo.id));
  }
  await db.insert(workOrderEvents).values({
    orgId: org.id,
    workOrderId: wo.id,
    userId: user.id,
    type: "comment",
    body: body || `Added ${photos.length} photo${photos.length === 1 ? "" : "s"}`,
  });
  revalidatePath(`/work-orders/${wo.id}`);
  return { ok: "Added" };
}
