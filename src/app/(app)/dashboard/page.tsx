import { needsReview, officeConflicts } from "@/lib/office-store";
import { myDay } from "@/lib/my-day";
import { and, asc, eq, gte, lt, lte, sql, type SQL } from "drizzle-orm";
import { openSuggestions } from "@/components/suggestion-list";
import { Today } from "@/components/today";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { buildBrief } from "@/lib/brief";
import { localNow } from "@/lib/brief-rules";
import { jobsToCheck } from "@/lib/jobs";
import Link from "next/link";
import { addDays } from "@/lib/dates";
import { navFor } from "@/lib/nav";
import { todayAttention } from "@/lib/today-attention";
import { listWorkOrders, workFilter, type WorkView } from "@/lib/work-order-list";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Today" };

export default async function Dashboard() {
  const { org, user, hidden, siteAdmin } = await requireSession();
  await generateDueMaintenance(org, await baseUrl());
  const db = await getDb();
  const { workOrders, pmTasks, assets } = schema;
  const now = new Date();
  const { date: today, hour } = localNow(org.timezone, now);
  const admin = user.role === "admin";
  const screens = navFor({ hidden, siteAdmin }).flatMap((t) => t.screens);
  const work = screens.some((s) => s.href === "/work-orders");
  const upkeep = screens.some((s) => s.href === "/upkeep");
  const routine = !hidden.includes("maintenance");
  const code = !hidden.includes("compliance");
  const live = and(
    eq(pmTasks.orgId, org.id),
    eq(pmTasks.active, true),
    routine && code ? undefined : eq(pmTasks.compliance, code),
  );
  const filtered = (where: SQL | undefined) => sql<number>`count(*) filter (where ${where})`.mapWith(Number);
  const jobs = (view: WorkView) => filtered(workFilter(view, today, user.id));
  const [counts, orders, due, schedule, notes, brief, visitsToReview] = await Promise.all([
    work
      ? db
          .select({
            active: jobs("active"),
            priority: jobs("priority"),
            overdue: jobs("overdue"),
            waiting: jobs(org.requireApproval ? "approval" : "unassigned"),
            review: jobs("review"),
            visits: jobs("visit"),
          })
          .from(workOrders)
          .where(eq(workOrders.orgId, org.id))
          .then(([row]) => row)
      : null,
    work ? listWorkOrders(org.id, { view: "active", limit: 5 }) : [],
    upkeep
      ? db
          .select({
            late: filtered(lt(pmTasks.nextDueDate, today)),
            soon: filtered(and(gte(pmTasks.nextDueDate, today), lte(pmTasks.nextDueDate, addDays(today, 30)))),
          })
          .from(pmTasks)
          .where(live)
          .then(([row]) => row)
      : null,
    upkeep
      ? db
          .select({
            id: pmTasks.id,
            title: pmTasks.title,
            nextDueDate: pmTasks.nextDueDate,
            intervalValue: pmTasks.intervalValue,
            intervalUnit: pmTasks.intervalUnit,
          })
          .from(pmTasks)
          .where(live)
          .orderBy(asc(pmTasks.nextDueDate))
          .limit(4)
      : [],
    admin ? openSuggestions(org.id) : [],
    admin ? buildBrief(org, now) : [],
    admin ? officeConflicts(org.id, today, 14, false).then(rows => rows.filter(needsReview).length) : 0,
  ]);
  // The active preview is already priority sorted. Only fetch more when
  // priority jobs exceed the preview or are attached to a scheduled visit.
  const priority = orders.filter(({ wo }) => wo.priority === "urgent" || wo.priority === "high");
  const attention = admin
    ? todayAttention(
        counts && counts.priority > priority.length
          ? await listWorkOrders(org.id, { view: "priority", limit: counts.priority })
          : priority,
        brief,
        notes.length,
      )
    : [];
  const fresh =
    admin &&
    !counts?.active &&
    !counts?.visits &&
    !schedule.length &&
    !(await db.$count(assets, eq(assets.orgId, org.id)));

  const trouble = siteAdmin ? await jobsToCheck() : [];

  return (
    <>
    {trouble.length > 0 && (
      <Link href="/settings#jobs" data-trouble className="mb-4 block rounded-xl bg-red-50 px-4 py-3 text-sm text-red-900 hover:bg-red-100">
        <strong>{trouble.length === 1 ? "An automatic job needs" : `${trouble.length} automatic jobs need`} a look:</strong> {trouble.join(", ")}
      </Link>
    )}
    {visitsToReview > 0 && (
      <Link href="/vendors/hours#visits" className="mb-4 flex flex-wrap items-center justify-between gap-1 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950 hover:bg-amber-100">
        <strong>{visitsToReview} vendor {visitsToReview === 1 ? "visit needs" : "visits need"} an office hours check in the next 14 days</strong>
        <span className="font-semibold">Review visits →</span>
      </Link>
    )}
    <Today
      assignments={await myDay(db,{orgId:org.id,userId:user.id,today,zone:org.timezone,now,hidden})}
      name={user.name}
      hour={hour}
      attention={attention}
      today={today}
      director={admin||user.canDirect}
      admin={admin}
      approvals={org.requireApproval}
      routine={routine}
      screens={screens}
      counts={counts}
      orders={orders}
      due={due}
      schedule={schedule}
      suggestions={notes.length}
      fresh={fresh}
    />
    </>
  );
}
