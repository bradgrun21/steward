import Link from "next/link";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { openTaskNow } from "@/app/actions/maintenance";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, PageHeader, Tag, buttonClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { COMPLIANCE_TEMPLATES } from "@/lib/compliance-templates";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { addDays, describeInterval, dueLabel, formatDate, formatDateTime, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Upkeep" };

const { pmTasks, workOrders, documents, assets, users } = schema;

const STATE = {
  overdue: { label: "Overdue", icon: "✕", style: "bg-red-100 text-red-800" },
  soon: { label: "Due soon", icon: "!", style: "bg-amber-100 text-amber-900" },
  current: { label: "Current", icon: "✓", style: "bg-emerald-100 text-emerald-800" },
} as const;

const FILTERS = [
  { key: "all", label: "All" },
  { key: "code", label: "Required by code" },
  { key: "overdue", label: "Overdue" },
  { key: "soon", label: "Due in 30 days" },
] as const;

// Recurring tasks and required inspections on one screen. Every task opens
// its own work order shortly before it is due.
export default async function UpkeepPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { org, hidden } = await requireTab("maintenance", "compliance");
  await generateDueMaintenance(org, await baseUrl());
  const db = await getDb();
  const today = todayIn(org.timezone);
  // someone with only one of the two switched on sees only that kind
  const seeRoutine = !hidden.includes("maintenance");
  const seeCode = !hidden.includes("compliance");
  const wanted = (await searchParams).show;
  const asked = FILTERS.find((f) => f.key === wanted)?.key ?? "all";
  const show = !seeRoutine ? (asked === "all" ? "code" : asked) : asked;

  const all = await db
    .select({ t: pmTasks, asset: assets.name, assignee: users.name })
    .from(pmTasks)
    .leftJoin(assets, eq(assets.id, pmTasks.assetId))
    .leftJoin(users, eq(users.id, pmTasks.assignedToId))
    .where(eq(pmTasks.orgId, org.id))
    .orderBy(asc(pmTasks.nextDueDate));
  const mine = all.filter(({ t }) => (t.compliance ? seeCode : seeRoutine));
  const ids = mine.map(({ t }) => t.id);
  const [wos, locs] = await Promise.all([
    ids.length
      ? db
          .select()
          .from(workOrders)
          .where(and(eq(workOrders.orgId, org.id), inArray(workOrders.pmTaskId, ids)))
          .orderBy(desc(workOrders.createdAt))
      : [],
    locationOptions(org.id),
  ]);
  const doneIds = wos.filter((w) => w.status === "done").map((w) => w.id);
  const reports = doneIds.length
    ? await db
        .select()
        .from(documents)
        .where(and(inArray(documents.workOrderId, doneIds), eq(documents.kind, "report")))
        .orderBy(desc(documents.createdAt))
    : [];

  const rows = mine.map(({ t, asset, assignee }) => {
    const history = wos.filter((w) => w.pmTaskId === t.id);
    const last = history.find((w) => w.status === "done") ?? null;
    return {
      t,
      asset,
      assignee,
      state: t.nextDueDate < today ? ("overdue" as const) : t.nextDueDate <= addDays(today, 30) ? ("soon" as const) : ("current" as const),
      open: history.find((w) => ACTIVE_STATUSES.includes(w.status)) ?? null,
      last,
      report: last ? (reports.find((r) => r.workOrderId === last.id) ?? null) : null,
      location: locs.find((l) => l.id === t.locationId)?.label,
    };
  });
  const live = rows.filter((r) => r.t.active);
  const n = {
    all: rows.length,
    code: rows.filter((r) => r.t.compliance).length,
    overdue: live.filter((r) => r.state === "overdue").length,
    soon: live.filter((r) => r.state === "soon").length,
  };
  const shown =
    show === "code" ? rows.filter((r) => r.t.compliance) : show === "overdue" || show === "soon" ? live.filter((r) => r.state === show) : rows;
  // paused tasks sink to the bottom
  shown.sort((a, b) => Number(b.t.active) - Number(a.t.active));
  const have = new Set(all.filter(({ t }) => t.compliance).map(({ t }) => t.title.toLowerCase()));
  const suggestions = seeCode && show === "code" ? COMPLIANCE_TEMPLATES.filter((t) => !have.has(t.title.toLowerCase())) : [];

  return (
    <>
      <PageHeader
        title="Upkeep"
        subtitle="Recurring tasks and required inspections. Each opens a work order shortly before it is due."
        action={
          <>
            {seeCode && <Link href="/maintenance/new?from=sticker" data-from-sticker className={secondaryButtonClass}>From a sticker photo</Link>}
            {seeCode && <Link href="/maintenance/new?compliance=1" className={seeRoutine ? secondaryButtonClass : buttonClass}>Add inspection</Link>}
            {seeRoutine && <Link href="/maintenance/new" className={buttonClass}>Add task</Link>}
          </>
        }
      />
      <div className="mb-4 flex gap-2 overflow-x-auto" role="group" aria-label="Show">
        {FILTERS.filter((f) => (f.key === "code" ? seeCode && seeRoutine : f.key === "all" ? seeRoutine : true)).map((f) => (
          <Link
            key={f.key}
            href={f.key === "all" ? "/upkeep" : `/upkeep?show=${f.key}`}
            data-filter={f.key}
            aria-current={show === f.key ? "true" : undefined}
            className={`shrink-0 rounded-lg border px-3 py-2 text-sm font-semibold ${
              show === f.key ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            } ${f.key === "overdue" && n.overdue > 0 && show !== f.key ? "!text-red-700" : ""}`}
          >
            {f.label} <span className="font-normal">· {n[f.key]}</span>
          </Link>
        ))}
      </div>

      {shown.length === 0 ? (
        <Empty title={rows.length === 0 ? "Nothing scheduled yet" : show === "overdue" ? "Nothing is overdue" : "Nothing here"}>
          {rows.length === 0
            ? "Good first ones: HVAC filters, fire extinguisher checks, backflow testing, gutter cleaning."
            : show === "code"
              ? "Pick from the common inspections below, or add your own."
              : "Try a different filter above."}
        </Empty>
      ) : (
        <Card className="divide-y divide-slate-100 overflow-hidden">
          {shown.map(({ t, state, open, last, report, location, asset, assignee }) => (
            <div key={t.id} data-task={t.title} data-code={t.compliance || undefined} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/maintenance/${t.id}`} className={`font-semibold hover:underline ${t.active ? "text-slate-900" : "text-slate-400"}`}>
                    {t.title}
                  </Link>
                  <p className="text-sm text-slate-500">
                    {[describeInterval(t.intervalValue, t.intervalUnit), t.compliance ? (t.authority ?? "Required by code") : null, asset, location, assignee]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  {t.active ? (
                    <>
                      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATE[state].style}`}>
                        <span aria-hidden>{STATE[state].icon}</span>
                        {STATE[state].label}
                      </span>
                      <p className="mt-1 text-sm font-medium text-slate-900">{formatDate(t.nextDueDate)}</p>
                      <p className="text-xs text-slate-500">{dueLabel(t.nextDueDate, today)}</p>
                    </>
                  ) : (
                    <Tag>Paused</Tag>
                  )}
                </div>
              </div>
              {t.active && (
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="text-slate-600">
                    {last ? (
                      <>
                        Last done{" "}
                        <Link href={`/work-orders/${last.id}`} className="font-medium text-brand hover:underline">
                          {formatDateTime(last.completedAt ?? last.createdAt, org.timezone).split(",").slice(0, 2).join(",")}
                        </Link>
                      </>
                    ) : (
                      "No completion recorded yet"
                    )}
                  </span>
                  {report ? (
                    <a href={`/docs/${report.id}`} target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">
                      View last report
                    </a>
                  ) : (
                    last && t.requiresDocument && <span className="font-medium text-amber-800">! No report on file</span>
                  )}
                  {open ? (
                    <Link href={`/work-orders/${open.id}`} className="font-medium text-brand hover:underline">
                      Work order #{open.number} is open
                    </Link>
                  ) : (
                    <ActionForm action={openTaskNow.bind(null, t.id)}>
                      <Submit variant="secondary" className="!px-3 !py-1.5">Start now</Submit>
                    </ActionForm>
                  )}
                </div>
              )}
            </div>
          ))}
        </Card>
      )}

      {suggestions.length > 0 && (
        <section className="mt-8">
          <h2 className="font-semibold text-slate-900">Common inspections to add</h2>
          <p className="mb-3 mt-1 text-sm text-slate-500">
            These are typical schedules, not legal advice. Confirm what applies to each building with your fire marshal, water
            utility, health department and insurer.
          </p>
          <Card className="divide-y divide-slate-100 overflow-hidden">
            {suggestions.map((s) => (
              <Link key={s.key} href={`/maintenance/new?template=${s.key}`} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-900">{s.title}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {describeInterval(s.intervalValue, s.intervalUnit)} · {s.authority}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold text-brand">Add</span>
              </Link>
            ))}
          </Card>
        </section>
      )}
    </>
  );
}
