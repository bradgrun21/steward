"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { COLUMNS, columnOf, type ColumnKey } from "@/lib/board";
import { isValidDate } from "@/lib/dates";
import { maybeAutoDispatch } from "@/lib/dispatch";
import { ownedId } from "@/lib/queries";
import { requestClosed } from "@/lib/visit-requests";
import { advanceSchedule, closeBlocker, rollFocusItems } from "@/lib/work-orders";

const { workOrders, workOrderEvents, users } = schema;

export type MoveResult = { ok?: string; error?: string; needsPerson?: boolean };

/**
 * Moves a card to another column of the board. A column is a reading of the
 * job's status, so a move changes the status and keeps the usual rules.
 */
export async function moveCard(
  id: string,
  to: ColumnKey,
  extra: { assignedToId?: string; dueDate?: string } = {},
): Promise<MoveResult> {
  const { org, user } = await requireTab("work-orders");
  if (!COLUMNS.some((c) => c.key === to)) return { error: "That isn't a column." };
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: "That work order no longer exists." };
  const db = await getDb();
  const [wo] = await db.select().from(workOrders).where(and(eq(workOrders.id, id), eq(workOrders.orgId, org.id)));
  if (!wo) return { error: "That work order no longer exists." };
  const from = columnOf(wo);
  if (!from) return { error: "That work order was cancelled." };
  if (from === to) return {};
  const log = (body: string, type: "status" | "assigned" | "approval" = "status") =>
    db.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, userId: user.id, type, body });
  const finish = () => {
    revalidatePath("/", "layout");
    return {};
  };

  if (to === "approval") return { error: "A job can't be sent back for approval." };

  if (from === "approval") {
    if (user.role !== "admin") return { error: "Only an admin can approve work." };
    if (to !== "assign") return { error: "Approve it first: move it to To assign, or open it to approve and send it to a vendor." };
    const [approved] = await db
      .update(workOrders)
      .set({ approvalStatus: "approved", approvedById: user.id, approvedAt: new Date(), nte: wo.nte ?? org.defaultNte })
      .where(eq(workOrders.id, wo.id))
      .returning();
    await log("Approved", "approval");
    await maybeAutoDispatch(org, approved, await baseUrl());
    return finish();
  }

  if (to === "done") {
    const blocker = await closeBlocker(wo);
    if (blocker) return { error: blocker };
    await db.update(workOrders).set({ status: "done", completedAt: new Date() }).where(eq(workOrders.id, wo.id));
    await log("Status changed to Done");
    if (wo.pmTaskId) await advanceSchedule(org, wo.pmTaskId);
    await rollFocusItems(org.id, wo.id, user.id);
    await requestClosed(wo.id, "done");
    return finish();
  }

  const reopened = from === "done";
  if (to === "assign") {
    if (wo.vendorId) return { error: "This job is with a vendor. Open it and take it back from them first." };
    await db.update(workOrders).set({ status: "open", assignedToId: null, completedAt: null }).where(eq(workOrders.id, wo.id));
    await log(reopened ? "Reopened, nobody assigned" : "Assigned to nobody", reopened ? "status" : "assigned");
    return finish();
  }

  if (to === "scheduled") {
    let assignedToId = wo.assignedToId;
    let assignedNow: string | null = null;
    if (!wo.vendorId && !assignedToId) {
      assignedToId = await ownedId(users, org.id, extra.assignedToId ?? "");
      if (!assignedToId) return { needsPerson: true };
      const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, assignedToId));
      assignedNow = u?.name ?? null;
    }
    const due = extra.dueDate ?? "";
    if (due && !isValidDate(due)) return { error: "The due date isn't a valid date." };
    await db
      .update(workOrders)
      .set({ status: "open", assignedToId, completedAt: null, ...(due ? { dueDate: due, reminderSentAt: null } : {}) })
      .where(eq(workOrders.id, wo.id));
    if (assignedNow) await log(`Assigned to ${assignedNow}`, "assigned");
    if (wo.status !== "open") await log(reopened ? "Reopened" : "Status changed to Open");
    return finish();
  }

  // to === "progress"
  await db.update(workOrders).set({ status: "in_progress", completedAt: null }).where(eq(workOrders.id, wo.id));
  await log(reopened ? "Reopened, in progress" : "Status changed to In progress");
  return finish();
}
