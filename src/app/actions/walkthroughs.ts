"use server";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema, type DB } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { ACTIVE_STATUSES, PRIORITIES } from "@/lib/constants";
import { formatDate, todayIn } from "@/lib/dates";
import { siteOf } from "@/lib/dispatch";
import { oneOf, optional, str, type ActionState } from "@/lib/form";
import { parsePin } from "@/lib/maps";
import { ownedId } from "@/lib/queries";
import {
  captureFinding, fillWalkDraft, submitWalkOrders, validateWalkRefs, walkDate,
  type WalkDraft, type WalkOrderDraft,
} from "@/lib/walk-batch";
import { ACTIONS, titleFrom } from "@/lib/walkthroughs";
import { createWorkOrder } from "@/lib/work-orders";

const { walkthroughs, walkthroughItems, locations, pmTasks, workOrders, focusItems } = schema;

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
    .where(and(eq(walkthroughItems.id, id), eq(walkthroughItems.orgId, orgId), eq(walkthroughs.orgId, orgId)));
  return row ?? null;
}

export async function startWalkthrough(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireTab("walkthroughs");
  const siteId = await siteOf(org.id, await ownedId(locations, org.id, str(fd, "siteId")));
  if (!siteId && str(fd, "siteId")) return { error: "Choose a valid building." };
  const db = await getDb();
  let site = "";
  if (siteId) {
    const [l] = await db.select({ name: locations.name }).from(locations).where(and(eq(locations.id, siteId), eq(locations.orgId, org.id)));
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

export async function saveWalkFinding(walkthroughId: string, fd: FormData) {
  const session = await requireTab("walkthroughs");
  const result = await captureFinding(await getDb(), session, walkthroughId, fd);
  if (result.ok) revalidatePath("/walkthroughs", "layout");
  return result;
}

/** Older capture forms have no client-generated retry ID. */
export async function addFinding(walkthroughId: string, fd: FormData) {
  if (!fd.has("id")) fd.set("id", crypto.randomUUID());
  return saveWalkFinding(walkthroughId, fd);
}

export async function updateWalkDraft(walkthroughId: string, row: WalkDraft & { draftFlags?: string[] }) {
  const session = await requireTab("walkthroughs");
  const result = await fillWalkDraft(await getDb(), session, walkthroughId, row);
  if (result.ok) revalidatePath("/walkthroughs", "layout");
  return result;
}

export async function createWalkOrders(walkthroughId: string, rows: WalkOrderDraft[]) {
  const session = await requireTab("walkthroughs");
  const result = await submitWalkOrders(await getDb(), session, walkthroughId, rows);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

/** Single-item decisions and batch submissions compete for the same finding.
 * Link the order before its transaction commits or any delivery can start. */
export async function decideItem(itemId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireTab("walkthroughs");
  const { org, user, hidden } = session;
  const row = await ownedItem(org.id, itemId);
  if (!row) return { error: "That item no longer exists." };
  const { item, walk } = row;
  if (item.workOrderId || item.action) return { error: "That item already has a decision." };
  const action = oneOf(fd, "action", ACTIONS, "wait");
  if (!(ACTIONS as readonly string[]).includes(str(fd, "action"))) return { error: "Choose what should happen." };
  const makeOrder = action === "work_order" || action === "in_house";
  if (makeOrder && hidden.includes("work-orders")) return { error: "Work orders are unavailable." };
  const db = await getDb();
  const note = optional(fd, "note", 2000);
  const title = str(fd, "title", 200) || item.title || titleFrom(note, "");
  if (makeOrder && !title) return { error: "Give it a short title so the work order makes sense." };
  const locationId = optional(fd, "locationId");
  const assignedToId = action === "in_house" ? optional(fd, "assignedToId") ?? user.id : null;
  if ([locationId, assignedToId].some(id => id && !UUID.test(id))) return { error: "Check the location and owner." };
  const priority = oneOf(fd, "priority", PRIORITIES, item.priority);
  const category = optional(fd, "category", 60);
  const date = walkDate.safeParse(fd.has("dueDate") ? optional(fd, "dueDate") : item.dueDate);
  if (!date.success) return { error: "Choose a valid due date." };
  const dueDate = date.data;
  const pin = await parsePin(org.id, fd);
  const invalid = await validateWalkRefs(db, session, walk, [{
    id: itemId, note: note ?? "", title, locationId, assignedToId, priority, category, dueDate, ...pin,
  }]);
  if (invalid) return { error: invalid };

  const conflict = new Error("This finding changed. Refresh to check its decision.");
  const link = async (tx: DB, workOrderId: string | null, pmTaskId: string | null) => {
    const [saved] = await tx.update(walkthroughItems).set({
      action, note, locationId, workOrderId, pmTaskId, decidedById: user.id, decidedAt: new Date(),
      ...(makeOrder ? { title, assignedToId, priority, category, dueDate } : {}),
    }).where(and(eq(walkthroughItems.id, item.id), eq(walkthroughItems.orgId, org.id),
      isNull(walkthroughItems.action), isNull(walkthroughItems.workOrderId))).returning({ id: walkthroughItems.id });
    if (!saved) throw conflict;
  };
  try {
    if (makeOrder) {
      await createWorkOrder({
        orgId: org.id, title,
        description: [note, `From walkthrough: ${walk.name}`].filter(Boolean).join("\n\n"),
        priority, source: "staff", createdById: user.id, locationId: locationId ?? walk.siteId,
        photos: item.photos.slice(0, 12), category, assignedToId, dueDate,
        base: action === "work_order" ? await baseUrl() : undefined,
      }, async (tx, wo) => {
        await link(tx, wo.id, null);
        if (pin?.pinMapId) await tx.update(workOrders).set(pin).where(and(eq(workOrders.id, wo.id), eq(workOrders.orgId, org.id)));
      });
    } else if (action === "visit") {
      const taskId = str(fd, "visitTaskId");
      const [task] = UUID.test(taskId)
        ? await db.select().from(pmTasks).where(and(eq(pmTasks.id, taskId), eq(pmTasks.orgId, org.id)))
        : [];
      if (!task) return { error: "Choose which recurring visit this belongs to." };
      if (!note && !item.photos.length) return { error: "Add a description or a photo first." };
      const [open] = await db.select({ id: workOrders.id }).from(workOrders)
        .where(and(eq(workOrders.orgId, org.id), eq(workOrders.pmTaskId, task.id), inArray(workOrders.status, ACTIVE_STATUSES)))
        .limit(1);
      await db.transaction(async tx => {
        await link(tx, null, task.id);
        await tx.insert(focusItems).values({
          orgId: org.id, pmTaskId: task.id, workOrderId: open?.id ?? null, note,
          photos: item.photos.slice(0, 6), createdById: user.id, ...(pin ?? {}),
        });
      });
    } else {
      await link(db, null, null);
    }
  } catch (e) {
    if (e === conflict) return { error: conflict.message };
    throw e;
  }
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
    .where(and(eq(walkthroughItems.id, row.item.id), eq(walkthroughItems.orgId, org.id),
      inArray(walkthroughItems.action, ["wait", "not_yet"]), isNull(walkthroughItems.workOrderId)));
  revalidatePath("/walkthroughs", "layout");
  return { ok: "Reopened" };
}

export async function removeItem(itemId: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("walkthroughs");
  const db = await getDb();
  const [removed] = await db.delete(walkthroughItems)
    .where(and(eq(walkthroughItems.id, itemId), eq(walkthroughItems.orgId, org.id), isNull(walkthroughItems.workOrderId),
      isNull(walkthroughItems.pmTaskId))).returning({ id: walkthroughItems.id });
  if (!removed) return { error: "This finding changed. Refresh to check its decision." };
  revalidatePath("/walkthroughs", "layout");
  return { ok: "Removed" };
}

export async function setWalkthroughStatus(id: string, status: "open" | "finished", _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("walkthroughs");
  if (status !== "open" && status !== "finished") return { error: "Choose a valid status." };
  const walk = await ownedWalk(org.id, id);
  if (!walk) return { error: "That walkthrough no longer exists." };
  const db = await getDb();
  await db
    .update(walkthroughs)
    .set({ status, finishedAt: status === "finished" ? new Date() : null })
    .where(and(eq(walkthroughs.id, walk.id), eq(walkthroughs.orgId, org.id)));
  revalidatePath("/walkthroughs", "layout");
  return { ok: status === "finished" ? "Finished" : "Reopened" };
}
