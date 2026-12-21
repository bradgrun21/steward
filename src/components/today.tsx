import Link from "next/link";
import { describeInterval, dueLabel, formatDate } from "@/lib/dates";
import type { IntervalUnit } from "@/lib/constants";
import type { WorkOrderRow } from "@/lib/work-order-list";
import { Icon, type IconName } from "./icon";
import { WorkOrderList } from "./work-order-list";
import { Card, Empty, buttonClass } from "./ui";

type TodayProps = {
  today: string;
  admin: boolean;
  approvals: boolean;
  routine: boolean;
  screens: { href: string; label: string }[];
  fresh: boolean;
  counts: { active: number; priority: number; overdue: number; waiting: number; review: number; visits: number } | null;
  orders: WorkOrderRow[];
  due: { late: number; soon: number } | null;
  schedule: { id: string; title: string; nextDueDate: string; intervalValue: number; intervalUnit: IntervalUnit }[];
  suggestions: number;
};

export function Today({
  today,
  admin,
  approvals,
  routine,
  screens,
  fresh,
  counts,
  orders,
  due,
  schedule,
  suggestions,
}: TodayProps) {
  const stats: { icon: IconName; label: string; value: number; view: string }[] = counts
    ? [
        { icon: "work", label: "Active orders", value: counts.active, view: "active" },
        { icon: "clock", label: "Overdue", value: counts.overdue, view: "overdue" },
        { icon: "flag", label: "High or urgent", value: counts.priority, view: "priority" },
        {
          icon: approvals ? "check" : "vendors",
          label: approvals ? "Needs approval" : "Unassigned",
          value: counts.waiting,
          view: approvals ? "approval" : "unassigned",
        },
      ]
    : [];
  const date = new Date(today + "T00:00:00Z").toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const addTask = routine ? "/maintenance/new" : "/upkeep/binder";
  return (
    <>
      <div className="st-welcome">
        <div>
          <h1>Today</h1>
          <time dateTime={today}>{date}</time>
        </div>
        <div className="no-print flex items-center gap-5">
          {admin && (
            <Link href="/brief" className="st-link">
              Morning brief
            </Link>
          )}
          {counts && (
            <Link href="/work-orders/new" className={buttonClass + " st-new"}>
              <Icon name="plus" />
              New work order
            </Link>
          )}
        </div>
      </div>

      {fresh && (
        <Card className="mb-5 p-5">
          <h2 className="mb-2 font-semibold">Getting started</h2>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {screens.some((s) => s.href === "/locations") && (
              <Link className="st-link" href="/locations">
                Add buildings and rooms
              </Link>
            )}
            {screens.some((s) => s.href === "/assets") && (
              <Link className="st-link" href="/assets/new">
                Add equipment
              </Link>
            )}
            {due && routine && (
              <Link className="st-link" href={addTask}>
                Schedule maintenance
              </Link>
            )}
            <Link className="st-link" href="/settings">
              Share your report link
            </Link>
          </div>
        </Card>
      )}
      {counts && (
        <nav aria-label="Work order totals" className="st-totals">
          {stats.map(({ icon, label, view, value }) => (
            <Link href={`/work-orders?view=${view}`} key={view} data-total={view} data-zero={value === 0 || undefined}>
              <span>
                <Icon name={icon} className="size-[1.125rem]" />
                {label}
              </span>
              <strong>{value}</strong>
            </Link>
          ))}
        </nav>
      )}
      {(!!counts?.review || (!!counts?.visits && orders.length > 0) || suggestions > 0) && (
        <div className="st-review" data-needs-you>
          {!!counts?.review && (
            <Link className="st-link" href="/work-orders?view=review">
              {counts.review} vendor {counts.review === 1 ? "job" : "jobs"} ready for review
            </Link>
          )}
          {!!counts?.visits && orders.length > 0 && (
            <Link className="st-link" href="/work-orders?view=visit">
              {counts.visits} waiting on a visit
            </Link>
          )}
          {suggestions > 0 && (
            <Link className="st-link" data-noticed href="/needs-you">
              {suggestions} Steward {suggestions === 1 ? "suggestion" : "suggestions"}
            </Link>
          )}
        </div>
      )}
      <div className={counts && due ? "st-today-grid" : ""}>
        {counts && (
          <section className="st-panel">
            <div className="st-panel-head">
              <h2>Work orders</h2>
              <Link className="st-link" href="/work-orders">
                View all
              </Link>
            </div>
            {orders.length ? (
              <WorkOrderList rows={orders} today={today} summary />
            ) : (
              <Empty title="No active orders">
                {counts.visits ? (
                  <Link href="/work-orders?view=visit" className="st-link">
                    {counts.visits} waiting on a visit
                  </Link>
                ) : (
                  <Link href="/work-orders/new" className="st-link">
                    Create a work order
                  </Link>
                )}
              </Empty>
            )}
          </section>
        )}
        {due && (
          <section className="st-panel">
            <div className="st-panel-head">
              <h2>Maintenance</h2>
              <Link className="st-link" href="/upkeep">
                View all
              </Link>
            </div>
            {schedule.length ? (
              <>
                {schedule.map((t) => {
                  const [month, day] = formatDate(t.nextDueDate).split(/[, ]/);
                  return (
                    <Link
                      key={t.id}
                      href={`/maintenance/${t.id}`}
                      className="st-scheduled"
                      data-late={t.nextDueDate < today || undefined}
                    >
                      <time dateTime={t.nextDueDate}>
                        <span>{month}</span>
                        {day}
                      </time>
                      <div className="min-w-0">
                        <h3>{t.title}</h3>
                        <p>
                          {t.nextDueDate <= today
                            ? dueLabel(t.nextDueDate, today)
                            : describeInterval(t.intervalValue, t.intervalUnit)}
                        </p>
                      </div>
                    </Link>
                  );
                })}
                {(due.late > 0 || due.soon > 0) && (
                  <div className="st-schedule-links">
                    {due.late > 0 && (
                      <Link className="st-link text-red-700!" href="/upkeep?show=overdue">
                        {due.late} overdue
                      </Link>
                    )}
                    {due.soon > 0 && (
                      <Link className="st-link" href="/upkeep?show=soon">
                        {due.soon} due in the next 30 days
                      </Link>
                    )}
                  </div>
                )}
              </>
            ) : (
              <Empty title="No maintenance scheduled">
                <Link href={addTask} className="st-link">
                  {routine ? "Schedule a task" : "Inspection binder"}
                </Link>
              </Empty>
            )}
          </section>
        )}
      </div>
      {!counts && !due && (
        <Card className="p-5">
          <h2 className="mb-2 font-semibold">Your tools</h2>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {screens
              .filter((s) => s.href !== "/dashboard")
              .map((s) => (
                <Link key={s.href} className="st-link" href={s.href}>
                  {s.label}
                </Link>
              ))}
            <Link className="st-link" href="/settings">
              Settings
            </Link>
          </div>
        </Card>
      )}
    </>
  );
}
