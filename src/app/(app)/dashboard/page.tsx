import { updateCover } from "@/app/actions/home-cover";
import { ActionForm, Submit } from "@/components/action-form";
import { PhotoInput } from "@/components/photo-input";
import Link from "next/link";
import { and, asc, count, eq, inArray, isNull, lt, lte } from "drizzle-orm";
import { NavIcon } from "@/components/nav";
import { AskBox } from "@/components/ask-box";
import { SuggestionList, openSuggestions } from "@/components/suggestion-list";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, Empty, PageHeader, buttonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { addDays, describeInterval, dueLabel, formatDate, todayIn } from "@/lib/dates";
import { aiConfigured } from "@/lib/nameplate";
import { navFor } from "@/lib/nav";
import { listWorkOrders } from "@/lib/work-order-list";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Home" };

const { workOrders, pmTasks, assets, locations, vendors, smsMessages } = schema;

function TileLink({ href, label, value, alert }: { href: string; label: string; value?: string; alert?: boolean }) {
  return (
    <Link
      href={href}
      className="flex items-center justify-between gap-2 border-t border-slate-100 py-2 text-sm font-semibold text-brand hover:underline"
    >
      {label}
      {value && <span className={`font-medium ${alert ? "text-red-700" : "text-slate-500"}`}>{value}</span>}
    </Link>
  );
}

export default async function Dashboard() {
  const { org, user, hidden, siteAdmin } = await requireSession();
  await generateDueMaintenance(org, await baseUrl());
  const db = await getDb();
  const today = todayIn(org.timezone);
  const admin = user.role === "admin";
  const active = and(eq(workOrders.orgId, org.id), inArray(workOrders.status, ACTIVE_STATUSES));
  const tasksLive = and(eq(pmTasks.orgId, org.id), eq(pmTasks.active, true));
  const n = async (q: Promise<{ n: number }[]>) => (await q)[0].n;

  const [
    open,
    urgent,
    overdue,
    waiting,
    review,
    unread,
    assetCount,
    placeCount,
    vendorCount,
    taskCount,
    codeCount,
    taskOverdue,
    taskSoon,
    attention,
    upcoming,
  ] = await Promise.all([
    n(db.select({ n: count() }).from(workOrders).where(active)),
    n(
      db
        .select({ n: count() })
        .from(workOrders)
        .where(and(active, inArray(workOrders.priority, ["urgent", "high"]))),
    ),
    n(
      db
        .select({ n: count() })
        .from(workOrders)
        .where(and(active, lt(workOrders.dueDate, today))),
    ),
    org.requireApproval
      ? n(
          db
            .select({ n: count() })
            .from(workOrders)
            .where(and(active, eq(workOrders.approvalStatus, "pending"))),
        )
      : n(
          db
            .select({ n: count() })
            .from(workOrders)
            .where(and(active, isNull(workOrders.assignedToId))),
        ),
    n(
      db
        .select({ n: count() })
        .from(workOrders)
        .where(and(active, eq(workOrders.vendorStatus, "completed"))),
    ),
    admin
      ? n(
          db
            .select({ n: count() })
            .from(smsMessages)
            .where(and(eq(smsMessages.orgId, org.id), eq(smsMessages.direction, "in"), isNull(smsMessages.readAt))),
        )
      : 0,
    n(db.select({ n: count() }).from(assets).where(eq(assets.orgId, org.id))),
    n(db.select({ n: count() }).from(locations).where(eq(locations.orgId, org.id))),
    n(
      db
        .select({ n: count() })
        .from(vendors)
        .where(and(eq(vendors.orgId, org.id), eq(vendors.active, true))),
    ),
    n(db.select({ n: count() }).from(pmTasks).where(tasksLive)),
    n(
      db
        .select({ n: count() })
        .from(pmTasks)
        .where(and(tasksLive, eq(pmTasks.compliance, true))),
    ),
    n(
      db
        .select({ n: count() })
        .from(pmTasks)
        .where(and(tasksLive, lt(pmTasks.nextDueDate, today))),
    ),
    n(
      db
        .select({ n: count() })
        .from(pmTasks)
        .where(and(tasksLive, lte(pmTasks.nextDueDate, addDays(today, 30)))),
    ),
    listWorkOrders(org.id, { view: "active", limit: 8 }),
    db.select().from(pmTasks).where(tasksLive).orderBy(asc(pmTasks.nextDueDate)).limit(6),
  ]);

  const noticed = admin ? await openSuggestions(org.id) : [];
  const tabs = navFor({ hidden, siteAdmin });
  const can = (href: string) => tabs.some((t) => t.screens.some((s) => s.href === href));
  // what is waiting on this person, most pressing first
  const stats = [
    org.requireApproval
      ? {
          label: admin ? "to approve" : "waiting for approval",
          value: waiting,
          href: "/work-orders?view=approval",
          hot: waiting > 0,
          show: can("/work-orders"),
        }
      : { label: "unassigned jobs", value: waiting, href: "/work-orders", hot: false, show: can("/work-orders") },
    {
      label: unread === 1 ? "unread text" : "unread texts",
      value: unread,
      href: "/messages",
      hot: unread > 0,
      show: admin,
    },
    {
      label: review === 1 ? "job ready to review" : "jobs ready to review",
      value: review,
      href: "/work-orders",
      hot: review > 0,
      show: can("/work-orders"),
    },
    {
      label: "tasks due in 30 days",
      value: taskSoon,
      href: "/upkeep?show=soon",
      hot: false,
      alert: taskOverdue > 0,
      show: can("/upkeep"),
    },
  ].filter((s) => s.show && s.value > 0);
  const COUNT: Record<string, string> = {
    "/work-orders": `${open} open${overdue ? `, ${overdue} overdue` : ""}`,
    "/locations": String(placeCount),
    "/assets": String(assetCount),
    "/vendors": String(vendorCount),
  };
  const fresh = open === 0 && assetCount === 0 && upcoming.length === 0;

  return (
    <>
      <PageHeader
        title="Today"
        subtitle={formatDate(today)}
        action={
          <>
            {can("/work-orders") && (
              <Link href="/work-orders/new" className={buttonClass}>
                + Work order
              </Link>
            )}
          </>
        }
      />
      <section className="relative mb-5">
        <div className="relative isolate overflow-hidden rounded-2xl bg-brand-dark text-white">
          {org.coverPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/files/${org.coverPhoto}`}
              alt=""
              className="absolute inset-0 -z-20 h-full w-full object-cover"
            />
          ) : (
            <svg
              viewBox="0 0 600 200"
              preserveAspectRatio="xMaxYMid slice"
              className="absolute inset-0 -z-20 h-full w-full"
              aria-hidden
            >
              <rect width="600" height="200" fill="#086048" />
              <circle cx="506" cy="69" r="37" fill="#ffd48a" />
              <path d="M0 153Q190 44 353 115T600 58V200H0" fill="#269f77" />
              <path d="M302 190V112L414 60 527 112V200Z" fill="#b2e6c5" />
              <path d="M414 60 527 112V200H414Z" fill="#71c39c" />
              <path d="M463 200V131L552 90 640 131V200Z" fill="#e3f3cb" />
              <path d="M552 90 640 131V200H552Z" fill="#91d8ac" />
              <path d="M0 166Q130 98 350 157T600 122V200H0" fill="#064739" />
            </svg>
          )}
          <div className="absolute inset-0 -z-10 bg-linear-to-r from-[#032f27]/95 via-[#032f27]/65 to-transparent" />
          <div className="p-4">
            {!can("/work-orders") && <span>{org.name}</span>}
            {can("/work-orders") && (
              <Link
                href="/work-orders"
                className="inline-block rounded-lg bg-white px-3 py-2 text-sm font-bold text-brand-dark"
              >
                {open} open · {urgent} high or urgent{overdue ? ` · ${overdue} overdue` : ""} →
              </Link>
            )}
          </div>
        </div>
        {admin && (
          <details className="no-print mt-1 text-sm">
            <summary className="cursor-pointer py-1 text-right font-medium text-brand">
              {org.coverPhoto ? "Change cover" : "Add cover photo"}
            </summary>
            <ActionForm action={updateCover} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <PhotoInput name="photo" multiple={false} label="Choose a building photo" />
              <Submit>Save cover</Submit>
              {org.coverPhoto && (
                <Submit variant="secondary" name="cover" value="hide" className="ml-2">
                  Hide photo
                </Submit>
              )}
            </ActionForm>
          </details>
        )}
      </section>
      {stats.length > 0 && (
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-needs-you>
          {stats.map((s) => (
            <Link key={s.label} href={s.href}>
              <Card className={`h-full p-3 hover:border-brand ${s.hot ? "!border-amber-400 !bg-amber-50" : ""}`}>
                <p className={`text-2xl font-bold tabular-nums ${s.alert ? "text-red-700" : "text-slate-900"}`}>
                  {s.value}
                </p>
                <p className="text-sm text-slate-600">{s.label}</p>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        {can("/work-orders") && (
          <section className="min-w-0 lg:col-span-3">
            <div className="mb-2 flex items-baseline justify-between">
              <h2 className="font-semibold text-slate-900">Action needed</h2>
              <Link href="/work-orders" className="text-sm font-medium text-brand hover:underline">
                View all
              </Link>
            </div>
            {attention.length ? (
              <WorkOrderList rows={attention.slice(0, 4)} today={today} />
            ) : (
              <Empty title="Nothing open">Every work order is closed.</Empty>
            )}
          </section>
        )}
        {can("/upkeep") && (
          <section className="min-w-0 lg:col-span-2">
            <div className="mb-2 flex items-baseline justify-between">
              <h2 className="font-semibold text-slate-900">Up next</h2>
              <Link href="/upkeep" className="text-sm font-medium text-brand hover:underline">
                Schedule
              </Link>
            </div>
            {upcoming.length ? (
              <Card className="divide-y divide-slate-100">
                {upcoming.slice(0, 4).map((t) => (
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
                <Link href="/maintenance/new" className="font-medium text-brand hover:underline">
                  Add a recurring task
                </Link>
              </Empty>
            )}
          </section>
        )}
      </div>
      {noticed.length > 0 && (
        <section className="mt-4" data-noticed>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold text-slate-900">Steward noticed</h2>
            <Link href="/needs-you" className="text-sm font-semibold text-brand hover:underline">
              See all {noticed.length}
            </Link>
          </div>
          <SuggestionList items={noticed.slice(0, 3)} />
        </section>
      )}
      {admin && aiConfigured() && (
        <div className="mt-4">
          <AskBox />
        </div>
      )}

      <details className="mt-5">
        <summary className="cursor-pointer font-semibold text-brand">All sections</summary>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-tiles>
          {tabs
            .filter((t) => t.key !== "home")
            .map((t) => (
              <Card key={t.key} className="p-4">
                <Link
                  href={t.href}
                  className="flex items-center gap-2.5 text-base font-bold text-slate-900 hover:underline"
                  data-tile={t.key}
                >
                  <span className="text-brand">
                    <NavIcon name={t.icon} className="h-6 w-6" />
                  </span>
                  {t.label}
                </Link>
                {t.key === "upkeep" && can("/upkeep") ? (
                  <>
                    {can("/cleaning") && <TileLink href="/cleaning" label="Cleaning" />}
                    <TileLink href="/upkeep" label="All tasks" value={String(taskCount)} />
                    {!hidden.includes("compliance") && !hidden.includes("maintenance") && (
                      <TileLink href="/upkeep?show=code" label="Required by code" value={String(codeCount)} />
                    )}
                    <TileLink
                      href="/upkeep?show=overdue"
                      label="Overdue"
                      value={String(taskOverdue)}
                      alert={taskOverdue > 0}
                    />
                  </>
                ) : (
                  t.screens.map((s) => <TileLink key={s.href} href={s.href} label={s.label} value={COUNT[s.href]} />)
                )}
              </Card>
            ))}
        </div>
      </details>

      {fresh && (
        <Card className="mt-6 p-5">
          <h2 className="font-semibold">Getting started</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-600">
            <li>
              <Link href="/locations" className="font-medium text-brand hover:underline">
                Add your buildings and rooms
              </Link>
            </li>
            <li>
              <Link href="/assets/new" className="font-medium text-brand hover:underline">
                Add your equipment
              </Link>{" "}
              and print its QR labels
            </li>
            <li>
              <Link href="/maintenance/new" className="font-medium text-brand hover:underline">
                Schedule recurring maintenance
              </Link>
            </li>
            <li>
              <Link href="/settings" className="font-medium text-brand hover:underline">
                Share the public report link
              </Link>{" "}
              with staff and volunteers
            </li>
          </ol>
        </Card>
      )}
    </>
  );
}
