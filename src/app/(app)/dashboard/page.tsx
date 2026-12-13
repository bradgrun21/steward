import Link from "next/link";
import { and, asc, count, eq, inArray, isNull, lt } from "drizzle-orm";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, Empty, PageHeader, buttonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { describeInterval, dueLabel, formatDate, todayIn } from "@/lib/dates";
import { listWorkOrders } from "@/lib/work-order-list";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Dashboard" };

const { workOrders, pmTasks, assets } = schema;

export default async function Dashboard() {
  const { org, user } = await requireSession();
  await generateDueMaintenance(org, await baseUrl());
  const db = await getDb();
  const today = todayIn(org.timezone);
  const active = and(eq(workOrders.orgId, org.id), inArray(workOrders.status, ACTIVE_STATUSES));

  const [[open], [urgent], [overdue], [unassigned], [assetCount], attention, upcoming] = await Promise.all([
    db.select({ n: count() }).from(workOrders).where(active),
    db.select({ n: count() }).from(workOrders).where(and(active, inArray(workOrders.priority, ["urgent", "high"]))),
    db.select({ n: count() }).from(workOrders).where(and(active, lt(workOrders.dueDate, today))),
    org.requireApproval
      ? db.select({ n: count() }).from(workOrders).where(and(active, eq(workOrders.approvalStatus, "pending")))
      : db.select({ n: count() }).from(workOrders).where(and(active, isNull(workOrders.assignedToId))),
    db.select({ n: count() }).from(assets).where(eq(assets.orgId, org.id)),
    listWorkOrders(org.id, { view: "active", limit: 8 }),
    db
      .select()
      .from(pmTasks)
      .where(and(eq(pmTasks.orgId, org.id), eq(pmTasks.active, true)))
      .orderBy(asc(pmTasks.nextDueDate))
      .limit(6),
  ]);

  const stats = [
    { label: "Open work orders", value: open.n, href: "/work-orders" },
    { label: "Urgent or high", value: urgent.n, href: "/work-orders", alert: urgent.n > 0 },
    { label: "Overdue", value: overdue.n, href: "/work-orders", alert: overdue.n > 0 },
    org.requireApproval
      ? { label: "Need your approval", value: unassigned.n, href: "/work-orders?view=approval", alert: unassigned.n > 0 }
      : { label: "Unassigned", value: unassigned.n, href: "/work-orders" },
  ];
  const fresh = open.n === 0 && assetCount.n === 0 && upcoming.length === 0;

  return (
    <>
      <PageHeader
        title={`Hello, ${user.name.split(" ")[0]}`}
        subtitle={org.name}
        action={
          <Link href="/work-orders/new" className={buttonClass}>
            New work order
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <Link key={s.label} href={s.href}>
            <Card className="p-4 hover:border-slate-300">
              <p className={`text-3xl font-bold tabular-nums ${s.alert ? "text-red-700" : "text-slate-900"}`}>{s.value}</p>
              <p className="mt-1 text-sm text-slate-500">{s.label}</p>
            </Card>
          </Link>
        ))}
      </div>

      {fresh && (
        <Card className="mt-6 p-5">
          <h2 className="font-semibold">Getting started</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-600">
            <li>
              <Link href="/locations" className="font-medium text-brand hover:underline">Add your buildings and rooms</Link>
            </li>
            <li>
              <Link href="/assets/new" className="font-medium text-brand hover:underline">Add your equipment</Link> and print its QR labels
            </li>
            <li>
              <Link href="/maintenance/new" className="font-medium text-brand hover:underline">Schedule recurring maintenance</Link>
            </li>
            <li>
              <Link href="/settings" className="font-medium text-brand hover:underline">Share the public report link</Link> with staff and volunteers
            </li>
          </ol>
        </Card>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <section className="min-w-0 lg:col-span-3">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="font-semibold text-slate-900">Needs attention</h2>
            <Link href="/work-orders" className="text-sm font-medium text-brand hover:underline">View all</Link>
          </div>
          {attention.length ? (
            <WorkOrderList rows={attention} today={today} />
          ) : (
            <Empty title="Nothing open">Every work order is closed.</Empty>
          )}
        </section>
        <section className="min-w-0 lg:col-span-2">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="font-semibold text-slate-900">Upcoming maintenance</h2>
            <Link href="/maintenance" className="text-sm font-medium text-brand hover:underline">Schedule</Link>
          </div>
          {upcoming.length ? (
            <Card className="divide-y divide-slate-100">
              {upcoming.map((t) => (
                <Link key={t.id} href={`/maintenance/${t.id}`} className="block px-4 py-3 hover:bg-slate-50">
                  <p className="truncate font-medium text-slate-900">{t.title}</p>
                  <p className={`text-sm ${t.nextDueDate < today ? "font-semibold text-red-700" : "text-slate-500"}`}>
                    {formatDate(t.nextDueDate)} · {dueLabel(t.nextDueDate, today)} ·{" "}
                    {describeInterval(t.intervalValue, t.intervalUnit).toLowerCase()}
                  </p>
                </Link>
              ))}
            </Card>
          ) : (
            <Empty title="No schedule yet">
              <Link href="/maintenance/new" className="font-medium text-brand hover:underline">Add a recurring task</Link>
            </Empty>
          )}
        </section>
      </div>
    </>
  );
}
