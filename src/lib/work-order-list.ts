import { and, desc, eq, ilike, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ACTIVE_STATUSES } from "./constants";
import { locationOptions } from "./queries";

const { workOrders, users, assets, vendors, focusItems } = schema;

/** true for a request that has been put on a recurring visit and is waiting for it */
export const onVisit = sql`exists (select 1 from ${focusItems} where ${focusItems.sourceWorkOrderId} = ${workOrders.id} and ${focusItems.done} = false)`;

export const priorityRank = sql`case ${workOrders.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`;

export type WorkView =
  "active" | "mine" | "approval" | "visit" | "done" | "all" | "overdue" | "priority" | "review" | "unassigned";

// The dashboard counts and the list must always describe the same set of jobs.
export function workFilter(view: WorkView, today: string, userId: string) {
  const active = inArray(workOrders.status, ACTIVE_STATUSES);
  switch (view) {
    case "active":
      return and(active, sql`not ${onVisit}`);
    case "visit":
      return and(active, onVisit);
    case "mine":
      return and(active, eq(workOrders.assignedToId, userId));
    case "approval":
      return and(active, eq(workOrders.approvalStatus, "pending"));
    case "overdue":
      return and(active, lt(workOrders.dueDate, today));
    case "priority":
      return and(active, inArray(workOrders.priority, ["urgent", "high"]));
    case "review":
      return and(active, eq(workOrders.vendorStatus, "completed"));
    case "unassigned":
      return and(active, isNull(workOrders.assignedToId), isNull(workOrders.vendorId), sql`not ${onVisit}`);
    case "done":
      return inArray(workOrders.status, ["done", "cancelled"]);
    case "all":
      return undefined;
  }
}

export type WorkOrderRow = Awaited<ReturnType<typeof listWorkOrders>>[number];

export async function listWorkOrders(
  orgId: string,
  opts: { view?: WorkView; today?: string; userId?: string; q?: string; where?: SQL; limit?: number } = {},
) {
  const db = await getDb();
  const view = opts.view ?? "all";
  const conds: (SQL | undefined)[] = [
    eq(workOrders.orgId, orgId),
    opts.where,
    workFilter(view, opts.today ?? "", opts.userId ?? ""),
  ];
  if (opts.q) {
    const like = `%${opts.q.replace(/[%_\\]/g, "\\$&")}%`;
    const n = Number(opts.q.replace(/^#/, ""));
    conds.push(
      or(
        ilike(workOrders.title, like),
        ilike(workOrders.description, like),
        Number.isInteger(n) && n > 0 ? eq(workOrders.number, n) : undefined,
      ),
    );
  }
  const rows = await db
    .select({
      wo: workOrders,
      assignee: users.name,
      asset: assets.name,
      vendor: vendors.name,
      visit: sql<boolean>`${onVisit}`,
    })
    .from(workOrders)
    .leftJoin(users, eq(users.id, workOrders.assignedToId))
    .leftJoin(assets, eq(assets.id, workOrders.assetId))
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(and(...conds))
    .orderBy(
      ...(view === "done" || view === "all"
        ? [desc(workOrders.createdAt)]
        : [priorityRank, sql`${workOrders.dueDate} asc nulls last`, desc(workOrders.createdAt)]),
    )
    .limit(opts.limit ?? 200);
  const locs = new Map((await locationOptions(orgId)).map((l) => [l.id, l.label]));
  return rows.map((r) => ({ ...r, location: r.wo.locationId ? (locs.get(r.wo.locationId) ?? null) : null }));
}
