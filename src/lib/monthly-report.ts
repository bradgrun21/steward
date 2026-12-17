import { and, asc, eq, gte, lt, lte } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { capitalPlan } from "./capital";
import { addDays, todayIn } from "./dates";
import { locationOptions } from "./queries";
import { monthRange, summarize, type ReportJob } from "./report-math";

const { workOrders, vendors, pmTasks, utilityBills } = schema;

function dayIn(d: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/** Everything the one-page monthly report shows for an organisation. */
export async function monthlyReport(org: Organization, month: string) {
  const db = await getDb();
  const today = todayIn(org.timezone);
  const { start, end } = monthRange(month);
  const [rows, locs, tasks, bills, plan] = await Promise.all([
    db
      .select({ wo: workOrders, vendor: vendors.name, required: pmTasks.compliance })
      .from(workOrders)
      .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
      .leftJoin(pmTasks, eq(pmTasks.id, workOrders.pmTaskId))
      .where(eq(workOrders.orgId, org.id)),
    locationOptions(org.id),
    db
      .select()
      .from(pmTasks)
      .where(and(eq(pmTasks.orgId, org.id), eq(pmTasks.active, true), lte(pmTasks.nextDueDate, addDays(today, 60))))
      .orderBy(asc(pmTasks.nextDueDate)),
    db
      .select({ cost: utilityBills.cost })
      .from(utilityBills)
      .where(and(eq(utilityBills.orgId, org.id), gte(utilityBills.periodEnd, start), lt(utilityBills.periodEnd, end))),
    capitalPlan(org.id, today),
  ]);
  const loc = new Map(locs.map((l) => [l.id, l]));
  const building = (id: string | null) => {
    const l = id ? loc.get(id) : undefined;
    return l ? (l.parentId ? (loc.get(l.parentId)?.name ?? l.name) : l.name) : null;
  };
  const jobs: ReportJob[] = rows.map(({ wo, vendor, required }) => {
    const closed = wo.completedAt ? dayIn(wo.completedAt, org.timezone) : null;
    return {
      id: wo.id,
      number: wo.number,
      title: wo.title,
      status: wo.status,
      source: wo.source,
      category: wo.category,
      building: building(wo.locationId),
      vendor,
      recurring: !!wo.pmTaskId,
      required: !!required,
      opened: dayIn(wo.createdAt, org.timezone),
      closed,
      billed: wo.invoiceAmount === null ? null : wo.invoiceCents !== null ? wo.invoiceCents / 100 : wo.invoiceAmount,
      billedOn: wo.invoiceAmount === null ? null : (wo.invoiceDate ?? closed ?? dayIn(wo.createdAt, org.timezone)),
    };
  });
  const year = Number(today.slice(0, 4));
  return {
    today,
    summary: summarize(jobs, month),
    utilities: bills.length ? bills.reduce((s, b) => s + b.cost, 0) / 100 : null,
    overdue: tasks.filter((t) => t.nextDueDate < today),
    comingUp: tasks.filter((t) => t.nextDueDate >= today),
    equipment: {
      pastLife: plan.rows.filter((r) => r.overdue),
      soon: plan.rows.filter((r) => !r.overdue && r.due !== null && r.due <= year + 2),
      watch: plan.rows.filter((r) => r.flag),
    },
  };
}
