import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { ACTIVE_STATUSES, type Priority } from "./constants";
import { addDays, addInterval, todayIn } from "./dates";
import { dispatchWorkOrder, maybeAutoDispatch } from "./dispatch";
import { notifyStaff } from "./notify";

const { organizations, workOrders, workOrderEvents, pmTasks, assets, users, vendors, focusItems } = schema;

type NewWorkOrder = {
  orgId: string;
  title: string;
  description?: string | null;
  priority?: Priority;
  source: "staff" | "public" | "pm" | "monitor";
  thermostatId?: string | null;
  locationId?: string | null;
  assetId?: string | null;
  pmTaskId?: string | null;
  assignedToId?: string | null;
  createdById?: string | null;
  reporterName?: string | null;
  reporterContact?: string | null;
  photos?: string[];
  dueDate?: string | null;
  category?: string | null;
  /** Site address for vendor links; when given, auto-dispatch may run. */
  base?: string;
};

export async function createWorkOrder({ base, ...input }: NewWorkOrder) {
  const db = await getDb();
  // The trade defaults to the asset's category so routing works from a QR scan.
  if (!input.category && input.assetId) {
    const [a] = await db.select({ category: assets.category }).from(assets).where(eq(assets.id, input.assetId));
    input.category = a?.category ?? null;
  }
  const [org] = await db.select().from(organizations).where(eq(organizations.id, input.orgId));
  // Who must approve: scheduled maintenance was approved when it was scheduled,
  // and an admin's own work orders need no second sign-off. Everything else waits.
  let approvalStatus: "not_required" | "pending" | "approved" = "not_required";
  if (org.requireApproval) {
    let byAdmin = false;
    if (input.createdById) {
      const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, input.createdById));
      byAdmin = u?.role === "admin";
    }
    approvalStatus = input.source === "pm" || byAdmin ? "approved" : "pending";
  }
  const [task] = input.pmTaskId ? await db.select().from(pmTasks).where(eq(pmTasks.id, input.pmTaskId)) : [];
  const wo = await db.transaction(async (tx) => {
    // Claim the next number for this organisation.
    const [{ number }] = await tx
      .update(organizations)
      .set({ nextWorkOrderNumber: sql`${organizations.nextWorkOrderNumber} + 1` })
      .where(eq(organizations.id, input.orgId))
      .returning({ number: sql<number>`${organizations.nextWorkOrderNumber} - 1` });
    const [wo] = await tx
      .insert(workOrders)
      .values({ ...input, number, photos: input.photos ?? [], approvalStatus, reminderDays: task?.reminderDays ?? null })
      .returning();
    await tx.insert(workOrderEvents).values({
      orgId: input.orgId,
      workOrderId: wo.id,
      userId: input.createdById ?? null,
      type: "created",
      body:
        input.source === "public"
          ? `Reported by ${input.reporterName || "a visitor"} using the public form`
          : input.source === "pm"
            ? "Opened automatically from the maintenance schedule"
            : input.source === "monitor"
              ? "Opened automatically from a thermostat reading"
              : null,
    });
    // focus items collected on the recurring task since the last visit ride along
    if (task) {
      await tx
        .update(focusItems)
        .set({ workOrderId: wo.id })
        .where(and(eq(focusItems.pmTaskId, task.id), isNull(focusItems.workOrderId), eq(focusItems.done, false)));
    }
    return wo;
  });
  if (task?.vendorId && base && approvalStatus !== "pending") {
    // a recurring task with its own vendor skips matching
    const [vendor] = await db.select().from(vendors).where(and(eq(vendors.id, task.vendorId), eq(vendors.active, true)));
    if (vendor) {
      await dispatchWorkOrder(org, wo, vendor, { nte: org.defaultNte, userId: null, base, auto: true });
      return wo;
    }
  }
  if (approvalStatus === "pending") {
    await notifyStaff(
      org.id,
      null,
      `Approval needed: #${wo.number} ${wo.title}`,
      `A new work order is waiting for your approval.${base ? `\n\n${base}/work-orders/${wo.id}` : ""}`,
    );
  } else if (base) {
    await maybeAutoDispatch(org, wo, base);
  }
  return wo;
}

/**
 * Opens a work order for every scheduled task that is coming due and does not
 * already have one open. Safe to call often.
 */
export async function generateDueMaintenance(org: Organization, base?: string): Promise<number> {
  const db = await getDb();
  const today = todayIn(org.timezone);
  const candidates = await db
    .select()
    .from(pmTasks)
    .where(
      and(
        eq(pmTasks.orgId, org.id),
        eq(pmTasks.active, true),
        // widest possible lead window; the exact check is below
        lte(pmTasks.nextDueDate, addDays(today, 366)),
      ),
    );
  const due = candidates.filter((t) => addDays(t.nextDueDate, -t.leadDays) <= today);
  if (due.length === 0) return 0;
  const open = await db
    .select({ pmTaskId: workOrders.pmTaskId })
    .from(workOrders)
    .where(
      and(
        eq(workOrders.orgId, org.id),
        inArray(workOrders.status, ACTIVE_STATUSES),
        inArray(
          workOrders.pmTaskId,
          due.map((t) => t.id),
        ),
      ),
    );
  const hasOpen = new Set(open.map((o) => o.pmTaskId));
  let created = 0;
  for (const t of due) {
    if (hasOpen.has(t.id)) continue;
    await createWorkOrder({
      orgId: org.id,
      title: t.title,
      description: t.instructions,
      source: "pm",
      pmTaskId: t.id,
      assetId: t.assetId,
      locationId: t.locationId,
      assignedToId: t.assignedToId,
      dueDate: t.nextDueDate,
      category: t.category,
      base,
    });
    created++;
  }
  return created;
}

/** When a scheduled work order is finished, move the schedule forward. */
export async function advanceSchedule(org: Organization, pmTaskId: string) {
  const db = await getDb();
  const [task] = await db
    .select()
    .from(pmTasks)
    .where(and(eq(pmTasks.id, pmTaskId), eq(pmTasks.orgId, org.id)));
  if (!task) return;
  const next = addInterval(todayIn(org.timezone), task.intervalValue, task.intervalUnit);
  await db.update(pmTasks).set({ nextDueDate: next }).where(eq(pmTasks.id, task.id));
}
