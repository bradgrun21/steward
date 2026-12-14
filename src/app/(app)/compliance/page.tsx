import Link from "next/link";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { openTaskNow } from "@/app/actions/maintenance";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, PageHeader, buttonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { COMPLIANCE_TEMPLATES } from "@/lib/compliance-templates";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { describeInterval, dueLabel, formatDate, formatDateTime, todayIn, addDays } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Compliance" };

const { pmTasks, workOrders, documents } = schema;

const STATE = {
  overdue: { label: "Overdue", icon: "✕", style: "bg-red-100 text-red-800" },
  soon: { label: "Due soon", icon: "!", style: "bg-amber-100 text-amber-900" },
  current: { label: "Current", icon: "✓", style: "bg-emerald-100 text-emerald-800" },
} as const;

export default async function CompliancePage() {
  const { org } = await requireTab("compliance");
  await generateDueMaintenance(org, await baseUrl());
  const db = await getDb();
  const today = todayIn(org.timezone);
  const tasks = await db
    .select()
    .from(pmTasks)
    .where(and(eq(pmTasks.orgId, org.id), eq(pmTasks.compliance, true), eq(pmTasks.active, true)))
    .orderBy(asc(pmTasks.nextDueDate));
  const ids = tasks.map((t) => t.id);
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

  const rows = tasks.map((t) => {
    const mine = wos.filter((w) => w.pmTaskId === t.id);
    const last = mine.find((w) => w.status === "done") ?? null;
    return {
      t,
      state: t.nextDueDate < today ? ("overdue" as const) : t.nextDueDate <= addDays(today, 30) ? ("soon" as const) : ("current" as const),
      open: mine.find((w) => ACTIVE_STATUSES.includes(w.status)) ?? null,
      last,
      report: last ? (reports.find((r) => r.workOrderId === last.id) ?? null) : null,
      location: locs.find((l) => l.id === t.locationId)?.label,
    };
  });
  const count = (s: keyof typeof STATE) => rows.filter((r) => r.state === s).length;
  const have = new Set(tasks.map((t) => t.title.toLowerCase()));
  const suggestions = COMPLIANCE_TEMPLATES.filter((t) => !have.has(t.title.toLowerCase()));

  return (
    <>
      <PageHeader
        title="Compliance"
        subtitle="Required inspections, when each is next due, and the paperwork to prove it was done."
        action={<Link href="/maintenance/new?compliance=1" className={buttonClass}>Add inspection</Link>}
      />
      {rows.length === 0 ? (
        <Empty title="No required inspections yet">Pick from the common ones below, or add your own.</Empty>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3">
            {(["overdue", "soon", "current"] as const).map((s) => (
              <Card key={s} className="p-4">
                <p className="text-2xl font-bold text-slate-900">{count(s)}</p>
                <p className="text-sm text-slate-600">
                  <span aria-hidden className={`mr-1.5 inline-grid h-5 w-5 place-items-center rounded-full text-xs font-bold ${STATE[s].style}`}>
                    {STATE[s].icon}
                  </span>
                  {s === "soon" ? "Due in 30 days" : STATE[s].label}
                </p>
              </Card>
            ))}
          </div>
          <Card className="divide-y divide-slate-100 overflow-hidden">
            {rows.map(({ t, state, open, last, report, location }) => (
              <div key={t.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link href={`/maintenance/${t.id}`} className="font-semibold text-slate-900 hover:underline">
                      {t.title}
                    </Link>
                    <p className="text-sm text-slate-500">
                      {[describeInterval(t.intervalValue, t.intervalUnit), t.authority, location].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATE[state].style}`}>
                      <span aria-hidden>{STATE[state].icon}</span>
                      {STATE[state].label}
                    </span>
                    <p className="mt-1 text-sm font-medium text-slate-900">{formatDate(t.nextDueDate)}</p>
                    <p className="text-xs text-slate-500">{dueLabel(t.nextDueDate, today)}</p>
                  </div>
                </div>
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
              </div>
            ))}
          </Card>
        </>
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
