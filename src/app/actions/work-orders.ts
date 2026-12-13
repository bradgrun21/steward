"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { PRIORITIES, PRIORITY_LABEL, STATUSES, STATUS_LABEL } from "@/lib/constants";
import { isValidDate } from "@/lib/dates";
import { oneOf, optional, str, type ActionState } from "@/lib/form";
import { ownedId } from "@/lib/queries";
import { parseReminder } from "@/lib/reminders";
import { savePhotos } from "@/lib/uploads";
import { advanceSchedule, createWorkOrder } from "@/lib/work-orders";

const { workOrders, workOrderEvents, assets, locations, users, pmTasks, documents } = schema;

async function loadOwned(orgId: string, id: string) {
  const db = await getDb();
  const [wo] = await db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.id, id), eq(workOrders.orgId, orgId)));
  return wo;
}

export async function createWorkOrderAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user, org } = await requireSession();
  const title = str(fd, "title", 200);
  if (!title) return { error: "Give the work order a short title." };
  const due = str(fd, "dueDate");
  if (due && !isValidDate(due)) return { error: "The due date isn't a valid date." };

  const assetId = await ownedId(assets, org.id, str(fd, "assetId"));
  let locationId = await ownedId(locations, org.id, str(fd, "locationId"));
  if (assetId && !locationId) {
    const db = await getDb();
    const [a] = await db.select({ locationId: assets.locationId }).from(assets).where(eq(assets.id, assetId));
    locationId = a?.locationId ?? null;
  }
  let photos: string[];
  try {
    photos = await savePhotos(org.id, fd.getAll("photos"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  const wo = await createWorkOrder({
    orgId: org.id,
    title,
    description: optional(fd, "description"),
    priority: oneOf(fd, "priority", PRIORITIES, "normal"),
    source: "staff",
    assetId,
    locationId,
    assignedToId: await ownedId(users, org.id, str(fd, "assignedToId")),
    createdById: user.id,
    dueDate: due || null,
    photos,
    category: optional(fd, "category", 60),
    base: await baseUrl(),
  });
  revalidatePath("/", "layout");
  redirect(`/work-orders/${wo.id}`);
}

export async function updateWorkOrder(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user, org } = await requireSession();
  const wo = await loadOwned(org.id, id);
  if (!wo) return { error: "That work order no longer exists." };
  const db = await getDb();

  const status = oneOf(fd, "status", STATUSES, wo.status);
  const priority = oneOf(fd, "priority", PRIORITIES, wo.priority);
  const assignedToId = await ownedId(users, org.id, str(fd, "assignedToId"));
  const due = str(fd, "dueDate");
  if (due && !isValidDate(due)) return { error: "The due date isn't a valid date." };

  const events: { type: "status" | "assigned"; body: string }[] = [];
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
  if (finishing && wo.pmTaskId) {
    const [task] = await db.select().from(pmTasks).where(eq(pmTasks.id, wo.pmTaskId));
    if (task?.requiresDocument) {
      const reports = await db
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.workOrderId, wo.id), eq(documents.kind, "report")))
        .limit(1);
      if (!reports.length) return { error: "Attach the inspection report before marking this done." };
    }
  }
  await db
    .update(workOrders)
    .set({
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
    .where(eq(workOrders.id, wo.id));
  if (events.length) {
    await db
      .insert(workOrderEvents)
      .values(events.map((e) => ({ ...e, orgId: org.id, workOrderId: wo.id, userId: user.id })));
  }
  if (finishing && wo.pmTaskId) await advanceSchedule(org, wo.pmTaskId);
  revalidatePath("/", "layout");
  return { ok: "Saved" };
}

export async function addComment(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user, org } = await requireSession();
  const wo = await loadOwned(org.id, id);
  if (!wo) return { error: "That work order no longer exists." };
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
