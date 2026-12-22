import Link from "next/link";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { openTaskNow } from "@/app/actions/maintenance";
import { ActionForm, Submit } from "@/components/action-form";
import { ActionMenu } from "@/components/action-menu";
import { GroupSummary } from "@/components/nested-list";
import { Fold } from "@/components/fold";
import { Card, Empty, PageHeader, Segmented, Tag, buttonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { COMPLIANCE_TEMPLATES } from "@/lib/compliance-templates";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { addDays, describeInterval, dueLabel, formatDate, formatDateTime, todayIn } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { locationOptions } from "@/lib/queries";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Maintenance" };

const { pmTasks, workOrders, documents, assets, users } = schema;

const STATE = {
  overdue: { label: "Overdue", icon: "✕", style: "bg-red-100 text-red-800" },
  soon: { label: "Due soon", icon: "!", style: "bg-amber-100 text-amber-900" },
  current: { label: "Current", icon: "✓", style: "bg-emerald-100 text-emerald-800" },
} as const;

const FILTERS = [
  { key: "all", label: "All" },
  { key: "code", label: "Inspections" },
  { key: "overdue", label: "Overdue" },
  { key: "soon", label: "Next 30 days" },
] as const;

// Recurring tasks and required inspections on one screen. Every task opens
// its own work order shortly before it is due.
export default async function UpkeepPage({ searchParams }: { searchParams: Promise<{ show?: string; by?: string }> }) {
  const { org, hidden } = await requireTab("maintenance", "compliance");
  await generateDueMaintenance(org, await baseUrl());
  const db = await getDb();
  const today = todayIn(org.timezone);
  // someone with only one of the two switched on sees only that kind
  const seeRoutine = !hidden.includes("maintenance");
  const seeCode = !hidden.includes("compliance");
  const sp = await searchParams;
  const wanted = sp.show;
  const by = sp.by === "equipment" ? "equipment" : "building";
  const asked = FILTERS.find((f) => f.key === wanted)?.key ?? "all";
  const show = !seeCode && asked === "code" ? "all" : !seeRoutine && asked === "all" ? "code" : asked;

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
  const woIds = wos.map((w) => w.id);
  const docs = woIds.length
    ? await db
        .select()
        .from(documents)
        .where(and(eq(documents.orgId, org.id), inArray(documents.workOrderId, woIds)))
        .orderBy(desc(documents.createdAt))
    : [];
  const reports = docs.filter((d) => d.kind === "report");
  const building = (id: string | null) => {
    const l = locs.find((x) => x.id === id);
    return (l?.parentId ? locs.find((x) => x.id === l.parentId)?.name : l?.name) ?? null;
  };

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
      // what this has cost over the last twelve months, from the invoices on its visits
      yearCents: history
        .filter((w) => w.invoiceAmount !== null && (w.invoiceDate ?? (w.completedAt ?? w.createdAt).toISOString().slice(0, 10)) >= addDays(today, -365))
        .reduce((n, w) => n + (w.invoiceCents ?? w.invoiceAmount! * 100), 0),
      units: (t.assetId ? 1 : 0) + t.moreAssetIds.length,
      files: docs.filter((d) => history.some((w) => w.id === d.workOrderId)).length,
      group: (by === "equipment" ? asset : building(t.locationId)) ?? (by === "equipment" ? "No equipment chosen" : "No building chosen"),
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
  const suggestions = seeRoutine && seeCode && show === "code" ? COMPLIANCE_TEMPLATES.filter((t) => !have.has(t.title.toLowerCase())) : [];

  type Row = (typeof rows)[number];
  const row = ({ t, state, open, last, report, location, asset, assignee, files, yearCents, units }: Row) => (

            <div key={t.id} data-task={t.title} data-code={t.compliance || undefined} className="px-3 py-3 sm:px-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/maintenance/${t.id}`} className={`font-semibold hover:underline ${t.active ? "text-slate-900" : "text-slate-400"}`}>
                    {t.title}
                  </Link>
                  <p className="text-sm text-slate-500">
                    {[describeInterval(t.intervalValue, t.intervalUnit), t.compliance ? (t.authority ?? "Required by code") : null, units > 1 ? `${units} units` : asset, location, assignee, yearCents ? `${dollars(yearCents)} in the last 12 months` : null]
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
                  <details className="order-last w-full">
                    <GroupSummary compact icon="clock" title="History and files" count={files || undefined} />
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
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
                      ) : null}
                      <Link href={`/maintenance/${t.id}#files`} data-row-files className="font-medium text-brand hover:underline">
                        {files ? `${files} file${files === 1 ? "" : "s"}` : t.compliance ? "Add a report" : "Add a file"}
                      </Link>
                    </div>
                  </details>
                  {last && !report && t.requiresDocument && <span className="font-medium text-amber-800">No report on file</span>}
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
  );
  // two kinds, each split by building or by equipment; every heading folds
  const kinds = [
    { key: "inspections", title: "Inspections", rows: shown.filter((r) => r.t.compliance) },
    { key: "recurring", title: "Recurring work", rows: shown.filter((r) => !r.t.compliance) },
  ].filter((k) => k.rows.length);
  const groupsOf = (list: Row[]) => {
    const names = [...new Set(list.map((r) => r.group))].sort((a, b) => Number(a.startsWith("No ")) - Number(b.startsWith("No ")) || a.localeCompare(b));
    return names.map((name) => ({ name, rows: list.filter((r) => r.group === name) }));
  };
  const link = (o: { show?: string; by?: string }) => {
    const q = new URLSearchParams();
    const sh = o.show ?? show;
    const b = o.by ?? by;
    if (sh !== "all") q.set("show", sh);
    if (b !== "building") q.set("by", b);
    return q.size ? `/upkeep?${q}` : "/upkeep";
  };
  return (
    <>
      <PageHeader
        grouped
        title="Maintenance"
        subtitle="Tasks and inspections create work orders before they’re due."
        action={
          <>
            {seeCode && seeRoutine && (
              <ActionMenu label="Inspection tools">
                <Link href="/maintenance/new?compliance=1">Add inspection</Link>
                <Link href="/maintenance/new?from=sticker" data-from-sticker>From a sticker photo</Link>
                <Link href="/upkeep/binder" data-binder>Inspection binder</Link>
              </ActionMenu>
            )}
            {seeRoutine
              ? <Link href="/maintenance/new" className={buttonClass}>Add task</Link>
              : <Link href="/upkeep/binder" className={buttonClass} data-binder>Inspection binder</Link>}
          </>
        }
      />
      <div className="st-task-filters mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented
          label="Show"
          items={FILTERS.filter((f) => (f.key === "code" ? seeCode : f.key === "all" ? seeRoutine : true)).map((f) => ({ href: link({ show: f.key }), label: f.label, count: n[f.key], current: show === f.key, alert: f.key === "overdue" && n.overdue > 0, data: f.key }))}
        />
        <div className="flex items-center gap-2 text-sm" data-group-by>
          <span className="text-slate-500">Group by</span>
          <Segmented label="Group by" items={(["building", "equipment"] as const).map((b) => ({ href: link({ by: b }), label: b === "building" ? "Building" : "Equipment", current: by === b }))} />
        </div>
      </div>

      {shown.length === 0 ? (
        <Empty title={rows.length === 0 ? "Nothing scheduled yet" : show === "overdue" ? "Nothing is overdue" : "Nothing here"}>
          {!seeRoutine ? "Review inspection records in the binder." : rows.length === 0
            ? "Good first ones: HVAC filters, fire extinguisher checks, backflow testing, gutter cleaning."
            : show === "code"
              ? "Pick from the common inspections below, or add your own."
              : "Try a different filter above."}
        </Empty>
      ) : (
        <div className="st-tree">
          {kinds.map((k) => {
            const groups = groupsOf(k.rows);
            const summary = groups.length === 1 ? groups[0].name :
              `${groups.length} ${by === "building" ? "locations" : "equipment groups"}`;
            return (
              <Fold key={k.key} id={`recurring:${k.key}`} title={k.title} count={k.rows.length}
                icon={k.key === "inspections" ? "safety" : "upkeep"} summary={summary}>
                <div data-kind={k.key}>
                  {groups.map((g) => (
                    <Fold key={g.name} id={`recurring:${k.key}:${by}:${g.name}`} title={g.name}
                      icon={by === "building" ? "buildings" : "equipment"} count={g.rows.length} level={2}>
                      <div data-group={g.name} className="divide-y divide-slate-100 sm:pl-9">{g.rows.map(row)}</div>
                    </Fold>
                  ))}
                </div>
              </Fold>
            );
          })}
        </div>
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
