import { and, asc, desc, eq, inArray, lte } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization, WorkOrder } from "@/db/schema";
import { spendByMonth } from "./client-rules";
import { ACTIVE_STATUSES } from "./constants";
import { addDays, todayIn } from "./dates";
import { reportJobs } from "./monthly-report";
import { locationOptions } from "./queries";
import { summarize } from "./report-math";

// What a client's own page shows. Every field is chosen by name: internal
// notes, the activity log, vendor links and reporters' contact details never
// leave this file.

const { workOrders, vendors, pmTasks } = schema;

export const INSPECTION_DAYS = 90;

const shown = {
  id: workOrders.id,
  number: workOrders.number,
  title: workOrders.title,
  description: workOrders.description,
  status: workOrders.status,
  priority: workOrders.priority,
  approvalStatus: workOrders.approvalStatus,
  approvedAt: workOrders.approvedAt,
  vendorStatus: workOrders.vendorStatus,
  scheduledFor: workOrders.scheduledFor,
  photos: workOrders.photos,
  locationId: workOrders.locationId,
  pmTaskId: workOrders.pmTaskId,
  nte: workOrders.nte,
  billed: workOrders.invoiceAmount,
  billedCents: workOrders.invoiceCents,
  createdAt: workOrders.createdAt,
  completedAt: workOrders.completedAt,
  vendor: vendors.name,
};

type Row = Pick<WorkOrder, "id" | "number" | "title" | "description" | "status" | "priority" | "approvalStatus" | "approvedAt" | "vendorStatus" | "scheduledFor" | "photos" | "locationId" | "pmTaskId" | "nte" | "createdAt" | "completedAt"> & {
  billed: number | null;
  billedCents: number | null;
  vendor: string | null;
};
export type ClientJob = Omit<Row, "billed" | "billedCents" | "locationId"> & { where: string | null; cost: number | null };

async function jobsWhere(orgId: string, which: { active?: boolean; id?: string }, limit = 200): Promise<ClientJob[]> {
  const db = await getDb();
  const rows: Row[] = await db
    .select(shown)
    .from(workOrders)
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(
      and(
        eq(workOrders.orgId, orgId),
        which.id ? eq(workOrders.id, which.id) : undefined,
        which.active === undefined ? undefined : inArray(workOrders.status, which.active ? ACTIVE_STATUSES : ["done"]),
      ),
    )
    .orderBy(which.active === false ? desc(workOrders.completedAt) : desc(workOrders.createdAt))
    .limit(limit);
  const places = new Map((await locationOptions(orgId)).map((l) => [l.id, l.label]));
  return rows.map(({ billed, billedCents, locationId, ...r }) => ({
    ...r,
    where: (locationId && places.get(locationId)) || null,
    cost: billed === null ? null : billedCents !== null ? billedCents / 100 : billed,
  }));
}

export const openWork = (orgId: string) => jobsWhere(orgId, { active: true });
export const finishedWork = (orgId: string, limit?: number) => jobsWhere(orgId, { active: false }, limit);
export const clientJob = async (orgId: string, id: string): Promise<ClientJob | null> =>
  /^[0-9a-f-]{36}$/.test(id) ? ((await jobsWhere(orgId, { id }, 1))[0] ?? null) : null;

export type Upcoming = { id: string; title: string; day: string; kind: "Inspection" | "Visit"; detail: string | null; late: boolean; jobId: string | null };

export async function clientHome(org: Organization) {
  const db = await getDb();
  const today = todayIn(org.timezone);
  const month = today.slice(0, 7);
  const [open, finished, inspections, jobs] = await Promise.all([
    openWork(org.id),
    finishedWork(org.id, 5),
    db
      .select({ id: pmTasks.id, title: pmTasks.title, day: pmTasks.nextDueDate, authority: pmTasks.authority })
      .from(pmTasks)
      .where(and(eq(pmTasks.orgId, org.id), eq(pmTasks.active, true), eq(pmTasks.compliance, true), lte(pmTasks.nextDueDate, addDays(today, INSPECTION_DAYS))))
      .orderBy(asc(pmTasks.nextDueDate)),
    reportJobs(org),
  ]);
  const required = new Set(inspections.map((i) => i.id));
  const visitFor = new Map(open.filter((j) => j.pmTaskId && required.has(j.pmTaskId)).map((j) => [j.pmTaskId!, j]));
  const upcoming: Upcoming[] = [
    ...inspections.map((i) => {
      const booked = visitFor.get(i.id);
      const visit = booked?.scheduledFor?.slice(0, 10) ?? null;
      const day = visit && visit >= today ? visit : i.day;
      return {
        id: i.id,
        title: i.title,
        day,
        kind: "Inspection" as const,
        detail: [day === visit ? "Booked" : null, i.authority ? `For the ${i.authority.charAt(0).toLowerCase()}${i.authority.slice(1)}` : null].filter(Boolean).join(" · ") || null,
        late: day < today,
        jobId: booked?.id ?? null,
      };
    }),
    // a booked visit for an inspection is already in the list above
    ...open
      .filter((j) => j.approvalStatus !== "pending" && j.scheduledFor && j.scheduledFor.slice(0, 10) >= today && !(j.pmTaskId && required.has(j.pmTaskId)))
      .map((j) => ({ id: j.id, title: j.title, day: j.scheduledFor!.slice(0, 10), kind: "Visit" as const, detail: j.vendor, late: false, jobId: j.id })),
  ].sort((a, b) => a.day.localeCompare(b.day));
  const { spend, lastMonth, yearToDate, byLocation } = summarize(jobs, month);
  return {
    today,
    waiting: open.filter((j) => j.approvalStatus === "pending"),
    open: open.filter((j) => j.approvalStatus !== "pending"),
    finished,
    upcoming,
    spending: {
      month: spend,
      lastMonth,
      year: yearToDate,
      months: spendByMonth(jobs, month),
      places: byLocation.filter((l) => l.yearToDate > 0).map((l) => ({ name: l.name, amount: l.yearToDate })),
    },
  };
}
