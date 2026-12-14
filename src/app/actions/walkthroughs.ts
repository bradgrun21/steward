"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { ACTIVE_STATUSES, PRIORITIES } from "@/lib/constants";
import { formatDate, todayIn } from "@/lib/dates";
import { siteOf } from "@/lib/dispatch";
import { oneOf, optional, str, type ActionState } from "@/lib/form";
import { parsePin } from "@/lib/maps";
import { ownedId } from "@/lib/queries";
import { savePhotos } from "@/lib/uploads";
import { ACTIONS, titleFrom } from "@/lib/walkthroughs";
import { createWorkOrder } from "@/lib/work-orders";

const { walkthroughs, walkthroughItems, locations, users, pmTasks, workOrders, focusItems } = schema;

const UUID = /^[0-9a-f-]{36}$/;

async function ownedWalk(orgId: string, id: string) {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const [w] = await db
    .select()
    .from(walkthroughs)
    .where(and(eq(walkthroughs.id, id), eq(walkthroughs.orgId, orgId)));
  return w ?? null;
}

async function ownedItem(orgId: string, id: string) {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const [row] = await db
    .select({ item: walkthroughItems, walk: walkthroughs })
    .from(walkthroughItems)
    .innerJoin(walkthroughs, eq(walkthroughs.id, walkthroughItems.walkthroughId))
    .where(and(eq(walkthroughItems.id, id), eq(walkthroughItems.orgId, orgId)));
  return row ?? null;
}

export async function startWalkthrough(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireTab("walkthroughs");
  const siteId = await siteOf(org.id, await ownedId(locations, org.id, str(fd, "siteId")));
  const db = await getDb();
  let site = "";
  if (siteId) {
    const [l] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, siteId));
    site = l?.name ?? "";
  }
  const name = str(fd, "name", 120) || `${site || "Walkthrough"}, ${formatDate(todayIn(org.timezone))}`;
  const [w] = await db
    .insert(walkthroughs)
    .values({ orgId: org.id, name, siteId, createdById: user.id })
    .returning({ id: walkthroughs.id });
  revalidatePath("/walkthroughs");
  redirect(`/walkthroughs/${w.id}`);
}

/**
 * Saves photos from the capture screen. Called once per item, so a long batch
 * uploads a little at a time and a dropped connection loses one item, not all.
 */
export async function addFinding(walkthroughId: string, fd: FormData): Promise<{ ok?: true; error?: string }> {
  const { org, user } = await requireTab("walkthroughs");
  const walk = await ownedWalk(org.id, walkthroughId);
  if (!walk) return { error: "That walkthrough no longer exists." };
  const note = optional(fd, "note", 2000);
  let photos: string[];
  try {
    photos = await savePhotos(org.id, fd.getAll("photos"), 12);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!photos.length && !note) return { error: "Add a photo or a note." };
  const db = await getDb();
  await db.insert(walkthroughItems).values({
    orgId: org.id,
    walkthroughId: walk.id,
    locationId: await ownedId(locations, org.id, str(fd, "locationId")),
    note,
    photos,
    createdById: user.id,
  });
  // new photos re-open a finished walkthrough
  if (walk.status === "finished") {
    await db.update(walkthroughs).set({ status: "open", finishedAt: null }).where(eq(walkthroughs.id, walk.id));
  }
  revalidatePath("/walkthroughs", "layout");
  return { ok: true };
}

/** The action step: what happens to one item. */
export async function decideItem(itemId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireTab("walkthroughs");
  const row = await ownedItem(org.id, itemId);
  if (!row) return { error: "That item no longer exists." };
  const { item, walk } = row;
  if (item.workOrderId) return { error: "This item already has a work order." };
  const action = oneOf(fd, "action", ACTIONS, "wait");
  if (!(ACTIONS as readonly string[]).includes(str(fd, "action"))) return { error: "Choose what should happen." };
  const note = optional(fd, "note", 2000);
  const locationId = await ownedId(locations, org.id, str(fd, "locationId"));
  const db = await getDb();

  let workOrderId: string | null = null;
  if (action === "work_order" || action === "in_house") {
    const title = str(fd, "title", 200) || titleFrom(note, "");
    if (!title) return { error: "Give it a short title so the work order makes sense." };
    const assignedToId = await ownedId(users, org.id, str(fd, "assignedToId"));
    const wo = await createWorkOrder({
      orgId: org.id,
      title,
      description: [note, `From walkthrough: ${walk.name}`].filter(Boolean).join("\n\n"),
      priority: oneOf(fd, "priority", PRIORITIES, "normal"),
      source: "staff",
      createdById: user.id,
      locationId: locationId ?? walk.siteId,
      photos: item.photos.slice(0, 12),
      category: optional(fd, "category", 60),
      // in-house work stays with our own people and is never offered to a vendor
      assignedToId: action === "in_house" ? (assignedToId ?? user.id) : null,
      base: action === "work_order" ? await baseUrl() : undefined,
    });
    workOrderId = wo.id;
    const pin = await parsePin(org.id, fd);
    if (pin?.pinMapId) await db.update(workOrders).set(pin).where(eq(workOrders.id, wo.id));
  }
  let pmTaskId: string | null = null;
  if (action === "visit") {
    const taskId = str(fd, "visitTaskId");
    const [task] = UUID.test(taskId)
      ? await db.select().from(pmTasks).where(and(eq(pmTasks.id, taskId), eq(pmTasks.orgId, org.id)))
      : [];
    if (!task) return { error: "Choose which recurring visit this belongs to." };
    if (!note && !item.photos.length) return { error: "Add a description or a photo first." };
    // if this round's work order is already open, the item goes straight on it
    const [open] = await db
      .select({ id: workOrders.id })
      .from(workOrders)
      .where(and(eq(workOrders.pmTaskId, task.id), inArray(workOrders.status, ACTIVE_STATUSES)))
      .limit(1);
    const pin = await parsePin(org.id, fd);
    await db.insert(focusItems).values({
      orgId: org.id,
      pmTaskId: task.id,
      workOrderId: open?.id ?? null,
      note,
      photos: item.photos.slice(0, 6),
      createdById: user.id,
      ...(pin ?? {}),
    });
    pmTaskId = task.id;
  }
  await db
    .update(walkthroughItems)
    .set({ action, note, locationId, workOrderId, pmTaskId, decidedById: user.id, decidedAt: new Date() })
    .where(eq(walkthroughItems.id, item.id));
  revalidatePath("/", "layout");
  return { ok: "Saved" };
}

/** Puts a Wait / Not yet item back in the undecided pile. */
export async function reopenItem(itemId: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("walkthroughs");
  const row = await ownedItem(org.id, itemId);
  if (!row) return { error: "That item no longer exists." };
  if (row.item.workOrderId) return { error: "This item already has a work order." };
  if (row.item.action === "visit") return { error: "This item is already on a visit list." };
  const db = await getDb();
  await db
    .update(walkthroughItems)
    .set({ action: null, decidedById: null, decidedAt: null })
    .where(eq(walkthroughItems.id, row.item.id));
  revalidatePath("/walkthroughs", "layout");
  return { ok: "Reopened" };
}

export async function removeItem(itemId: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("walkthroughs");
  const db = await getDb();
  await db.delete(walkthroughItems).where(and(eq(walkthroughItems.id, itemId), eq(walkthroughItems.orgId, org.id)));
  revalidatePath("/walkthroughs", "layout");
  return { ok: "Removed" };
}

export async function setWalkthroughStatus(id: string, status: "open" | "finished", _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("walkthroughs");
  const walk = await ownedWalk(org.id, id);
  if (!walk) return { error: "That walkthrough no longer exists." };
  const db = await getDb();
  await db
    .update(walkthroughs)
    .set({ status, finishedAt: status === "finished" ? new Date() : null })
    .where(eq(walkthroughs.id, walk.id));
  revalidatePath("/walkthroughs", "layout");
  return { ok: status === "finished" ? "Finished" : "Reopened" };
}
