import { automaticVendorSends } from "@/lib/vendor-switch";
import { and, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { Organization, WorkOrder } from "@/db/schema";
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
  source: "staff" | "public" | "pm" | "monitor" | "text";
  thermostatId?: string | null;
  locationId?: string | null;
  assetId?: string | null;
  pmTaskId?: string | null;
  assignedToId?: string | null;
  createdById?: string | null;
  asanaItemId?:string;
  reporterEmail?:string|null;
  reporterName?: string | null;
  reporterContact?: string | null;
  reporterSmsConsent?: boolean;
  photos?: string[];
  dueDate?: string | null;
  category?: string | null;
  /** Site address for vendor links; when given, auto-dispatch may run. */
  base?: string;
};

type OrderValues = Omit<NewWorkOrder, "orgId" | "base"> &
  Partial<Pick<WorkOrder, "reminderDays" | "pinMapId" | "pinX" | "pinY">>;

/** Reserve consecutive numbers and record creation in the caller's transaction.
 * Delivery and vendor dispatch stay outside this function. */
export async function insertWorkOrders(
  tx: DB,
  org: Pick<Organization, "id" | "requireApproval">,
  byAdmin: boolean,
  inputs: OrderValues[],
) {
  if (!inputs.length) return [];
  const [{ first }] = await tx
    .update(organizations)
    .set({ nextWorkOrderNumber: sql`${organizations.nextWorkOrderNumber} + ${inputs.length}` })
    .where(eq(organizations.id, org.id))
    .returning({ first: sql<number>`${organizations.nextWorkOrderNumber} - ${inputs.length}` });
  const orders = await tx.insert(workOrders).values(inputs.map((input, i): typeof workOrders.$inferInsert => ({
    ...input, orgId: org.id, number: first + i, photos: input.photos ?? [],
    approvalStatus: !org.requireApproval ? "not_required" : input.source === "pm" || byAdmin ? "approved" : "pending",
  }))).returning();
  // SQL RETURNING does not guarantee row order.
  orders.sort((a, b) => a.number - b.number);
  await tx.insert(workOrderEvents).values(orders.map(wo => ({
    orgId: org.id, workOrderId: wo.id, userId: wo.createdById, type: "created" as const,
    body: wo.source === "public" ? `Reported by ${wo.reporterName || "a visitor"} ${wo.createdById ? "from their client page" : "using the public form"}`
      : wo.source === "pm" ? "Opened automatically from the maintenance schedule"
      : wo.source === "monitor" ? "Opened automatically from a thermostat reading"
      : wo.source === "text" ? "Sent in by text message" : null,
  })));
  return orders;
}

export async function createWorkOrder(
  { base, ...input }: NewWorkOrder,
  link?: (tx: DB, order: WorkOrder) => Promise<void>,
) {
  const db = await getDb();
  // The trade defaults to the asset's category so routing works from a QR scan.
  if (!input.category && input.assetId) {
    const [a] = await db.select({ category: assets.category }).from(assets).where(eq(assets.id, input.assetId));
    input.category = a?.category ?? null;
  }
  const [org] = await db.select().from(organizations).where(eq(organizations.id, input.orgId));
  let byAdmin = false;
  if (org.requireApproval && input.createdById) {
    const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, input.createdById));
    byAdmin = u?.role === "admin";
  }
  const [task] = input.pmTaskId ? await db.select().from(pmTasks).where(eq(pmTasks.id, input.pmTaskId)) : [];
  const wo = await db.transaction(async (tx) => {
    const [wo] = await insertWorkOrders(tx, org, byAdmin, [{ ...input, reminderDays: task?.reminderDays ?? null }]);
    if (link) await link(tx, wo);
    // focus items collected on the recurring task since the last visit ride along
    if (task) {
      await tx
        .update(focusItems)
        .set({ workOrderId: wo.id })
        .where(and(eq(focusItems.pmTaskId, task.id), isNull(focusItems.workOrderId), eq(focusItems.done, false)));
    }
    // a visit that covers several units gets one line per unit to check off
    const unitIds = task ? [...new Set([task.assetId, ...task.moreAssetIds].filter((x): x is string => !!x))] : [];
    if (task && unitIds.length > 1) {
      const units = await tx.select({ id: assets.id, name: assets.name }).from(assets).where(and(eq(assets.orgId, input.orgId), inArray(assets.id, unitIds)));
      const ordered = units.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      if (ordered.length) await tx.insert(focusItems).values(ordered.map((u) => ({ orgId: input.orgId, workOrderId: wo.id, note: `Unit: ${u.name}` })));
    }
    return wo;
  });
  if (automaticVendorSends && task?.vendorId && base && wo.approvalStatus !== "pending") {
    // a recurring task with its own vendor skips matching
    const [vendor] = await db.select().from(vendors).where(and(eq(vendors.id, task.vendorId), eq(vendors.active, true)));
    if (vendor) {
      await dispatchWorkOrder(org, wo, vendor, { nte: org.defaultNte, userId: null, base, auto: true });
      return wo;
    }
  }
  await routeWorkOrder(org, wo, base);
  return wo;
}

export async function routeWorkOrder(org: Organization, wo: WorkOrder, base?: string) {
  if (wo.approvalStatus === "pending") {
    await notifyStaff(
      org.id,
      null,
      `Approval needed: #${wo.number} ${wo.title}`,
      `A new work order is waiting for your approval.${base ? `\n\n${base}/work-orders/${wo.id}` : ""}`,
    );
  } else if (base) {
    await maybeAutoDispatch(org, wo, base);
  }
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

/** What stops this job from being marked done, if anything. */
export async function closeBlocker(wo: { id: string; pmTaskId: string | null }): Promise<string | null> {
  if (!wo.pmTaskId) return null;
  const db = await getDb();
  const [task] = await db.select().from(schema.pmTasks).where(eq(schema.pmTasks.id, wo.pmTaskId));
  if (!task?.requiresDocument) return null;
  const reports = await db
    .select({ id: schema.documents.id })
    .from(schema.documents)
    .where(and(eq(schema.documents.workOrderId, wo.id), eq(schema.documents.kind, "report")))
    .limit(1);
  return reports.length ? null : "Attach the inspection report before marking this done.";
}

/**
 * Housekeeping after a job is closed. Anything on a recurring visit that the
 * team hasn't checked off goes back on the list for the next visit instead of
 * disappearing with this job. Returns how many items moved.
 */
export async function rollFocusItems(orgId: string, workOrderId: string, userId: string | null): Promise<number> {
  const db = await getDb();
  const rolled = await db
    .update(schema.focusItems)
    .set({ workOrderId: null, vendorDoneAt: null })
    .where(
      and(eq(schema.focusItems.workOrderId, workOrderId), eq(schema.focusItems.done, false), isNotNull(schema.focusItems.pmTaskId)),
    )
    .returning({ id: schema.focusItems.id });
  const moved = rolled.length;
  if (moved) {
    await db.insert(schema.workOrderEvents).values({
      orgId,
      workOrderId,
      userId,
      type: "status",
      body: `${moved} focus item${moved === 1 ? " was" : "s were"} not checked off and moved to the next visit`,
    });
  }
  return moved;
}
