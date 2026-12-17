"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { ACTIVE_STATUSES, PRIORITIES, PRIORITY_LABEL, type Priority } from "@/lib/constants";
import { formatDate, isValidDate } from "@/lib/dates";
import type { ActionState } from "@/lib/form";
import { sendToVisit, requestClosed } from "@/lib/visit-requests";
import { checkRecentBills } from "@/lib/watchdog";
import { rollFocusItems } from "@/lib/work-orders";

const { suggestions, workOrders, workOrderEvents } = schema;

async function open(orgId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const db = await getDb();
  const [s] = await db.select().from(suggestions).where(and(eq(suggestions.id, id), eq(suggestions.orgId, orgId), eq(suggestions.status, "open")));
  return s ?? null;
}

async function close(id: string, userId: string, status: "accepted" | "dismissed") {
  const db = await getDb();
  await db.update(suggestions).set({ status, resolvedById: userId, resolvedAt: new Date() }).where(eq(suggestions.id, id));
  revalidatePath("/", "layout");
}

/** Does what the suggestion proposed. */
export async function acceptSuggestion(id: string, _prev: ActionState, _fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  const s = await open(org.id, id);
  if (!s) return { error: "That one was already answered." };
  const db = await getDb();
  const [wo] = await db.select().from(workOrders).where(and(eq(workOrders.id, s.workOrderId), eq(workOrders.orgId, org.id)));
  if (!wo) return { error: "That work order no longer exists." };
  const note = (body: string, workOrderId = wo.id) => db.insert(workOrderEvents).values({ orgId: org.id, workOrderId, userId: user.id, type: "status", body });

  if (s.kind === "priority") {
    const priority = PRIORITIES.find((p) => p === s.data.priority) as Priority | undefined;
    if (!priority) return { error: "This suggestion can't be applied. Dismiss it and set the priority on the work order." };
    await db.update(workOrders).set({ priority }).where(eq(workOrders.id, wo.id));
    await note(`Priority changed to ${PRIORITY_LABEL[priority]} (suggested by Steward)`);
  } else if (s.kind === "visit") {
    const res = await sendToVisit(org.id, user.id, s.data.pmTaskId ?? "", [wo.id]);
    if ("error" in res) return { error: res.error };
  } else if (s.kind === "duplicate") {
    const [other] = await db.select().from(workOrders).where(and(eq(workOrders.id, s.data.otherId ?? ""), eq(workOrders.orgId, org.id)));
    if (!other) return { error: "The other work order no longer exists. Dismiss this instead." };
    if (!ACTIVE_STATUSES.includes(wo.status)) return { error: "This work order is already closed." };
    await db.update(workOrders).set({ status: "cancelled", completedAt: null }).where(eq(workOrders.id, wo.id));
    await note(`Closed as a repeat of #${other.number}`);
    await note(`Also reported${wo.reporterName ? ` by ${wo.reporterName}` : ""} as #${wo.number}: “${wo.title}”`, other.id);
    await rollFocusItems(org.id, wo.id, user.id);
    await requestClosed(wo.id, "cancelled");
  } else if (s.kind === "report") {
    const next = s.data.nextDueDate ?? "";
    if (!isValidDate(next)) return { error: "There is no date to set here. Mark this as looked at instead." };
    const moved = await db
      .update(schema.pmTasks)
      .set({ nextDueDate: next })
      .where(and(eq(schema.pmTasks.id, s.data.pmTaskId ?? ""), eq(schema.pmTasks.orgId, org.id)))
      .returning({ id: schema.pmTasks.id });
    if (!moved.length) return { error: "That inspection no longer exists. Dismiss this instead." };
    await note(`Next due date set to ${formatDate(next)}, from the inspection report`);
  } else {
    return { error: "There is nothing to apply here. Open the bill, then mark this as looked at." };
  }
  await close(s.id, user.id, "accepted");
  return { ok: "Done." };
}

/** Leaves things as they are and takes the note off the list. */
export async function dismissSuggestion(id: string, _prev: ActionState, _fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  const s = await open(org.id, id);
  if (s) await close(s.id, user.id, "dismissed");
  return { ok: "Dismissed." };
}

export async function recheckBills(_prev: ActionState, _fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const found = await checkRecentBills(org.id);
  revalidatePath("/", "layout");
  return { ok: found ? `Found ${found} bill${found === 1 ? "" : "s"} worth a look.` : "Checked the last year of bills. Nothing new stood out." };
}
