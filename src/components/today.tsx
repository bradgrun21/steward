import { GroupSummary } from "@/components/nested-list";
import Link from "next/link";
import { describeInterval, dueLabel, formatDate } from "@/lib/dates";
import type { IntervalUnit } from "@/lib/constants";
import type { WorkOrderRow } from "@/lib/work-order-list";
import { Icon, type IconName } from "./icon";
import { WorkOrderList } from "./work-order-list";
import { Card, Empty } from "./ui";
import { AskSteward, FieldShortcuts } from "./ask-steward";
import { CampusArt } from "./campus-art";
import type { TodayAttention } from "@/lib/today-attention";

const actionIcons: Record<TodayAttention["kind"], IconName> = {
  urgent: "flag", approval: "work", review: "check", stuck: "clock",
  invoice: "expenses", message: "inbox", suggestion: "chat",
};

function AttentionRows({ rows }: { rows: TodayAttention[] }) {
  return rows.map(({ title, detail, href, kind }) => {
    const number = title.match(/^#\d+ /)?.[0];
    return <Link key={href} href={href} className="st-next" data-kind={kind}>
      <span><Icon name={actionIcons[kind]} /></span>
      <div><h3>{title.slice(number?.length ?? 0)}</h3>
        <p>{number && number.trim() + " · "}{detail}</p>
      </div>
      <Icon name="down" className="size-4 -rotate-90" />
    </Link>;
  });
}

function Attention({ rows }: { rows: TodayAttention[] }) {
  return <section className="st-panel st-attention" data-needs-you>
    <div className="st-panel-head">
      <h2>Needs you <span>{rows.length}</span></h2>
      <Link href="/brief" className="st-link">Full brief</Link>
    </div>
    <AttentionRows rows={rows.slice(0, 4)} />
    {rows.length > 4 && <details>
      <GroupSummary compact icon="list" title="Show more" count={rows.length - 4} />
      <AttentionRows rows={rows.slice(4)} />
    </details>}
  </section>;
}

type TodayProps = {
  eventJobs?: {id:string;task:string;category?:string|null;event:string;due:string;time?:string;teardown:boolean}[];
  name: string;
  hour: number;
  attention: TodayAttention[];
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
  eventJobs = [],
  name, hour, attention,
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
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const first = name.trim().split(/\s+/)[0];
  const focus = admin && attention.length > 0;
  const showReview = !!counts?.review && !attention.some((item) => item.kind === "review");
  const showSuggestions = suggestions > 0 && !attention.some((item) => item.kind === "suggestion");
  return (
    <div className="st-day">
      <section className="st-day-hero">
        <CampusArt />
        <div>
          <time dateTime={today}>{date}</time>
          <h1><span className="sr-only">Today. </span>{greeting}{first && <>, <span className="st-first">{first}</span></>}</h1>
          <AskSteward home />
        </div>
      </section>
      <FieldShortcuts />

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
      <div className={counts && due ? "st-today-grid" : ""}>
        <div className="st-focus">
          {focus && <Attention rows={attention} />}
          {eventJobs.length > 0 && <details open className="st-tree st-branch">
            <GroupSummary icon="calendar" title="My event tasks" summary="Due today or earlier" count={eventJobs.length}/>
            <div className="st-contents">{eventJobs.map((job,i)=><Link key={job.id+i} className="st-leaf st-child" href={"/events/"+job.id+"#"+(job.teardown?"teardown":"setup")}>
              <span>{job.task}<small className="block text-slate-600">{job.event} · {job.category || (job.teardown?"Teardown":"Setup")} · {dueLabel(job.due,today)}{job.time&&" · "+job.time}</small></span>
            </Link>)}</div>
          </details>}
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
          {(showReview || showSuggestions || !!counts?.visits || (admin && !focus)) && (
            <div className="st-links">
              {admin && !focus && <Link className="st-link" href="/brief">Morning brief</Link>}
              {showReview && <Link className="st-link" href="/work-orders?view=review">{counts.review} ready for review</Link>}
              {!!counts?.visits && <Link className="st-link" href="/work-orders?view=visit">{counts.visits} waiting on a visit</Link>}
              {showSuggestions && <Link className="st-link" href="/needs-you">{suggestions} suggestions</Link>}
            </div>
          )}
          {counts && !focus && (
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
        </div>
        {due && (
          <section className="st-panel">
            <div className="st-panel-head">
              <h2>Upcoming maintenance</h2>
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
    </div>
  );
}
