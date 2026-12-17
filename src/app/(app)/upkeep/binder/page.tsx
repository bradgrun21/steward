import Link from "next/link";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { PrintButton } from "@/components/print-button";
import { Card, Empty, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { addDays, describeInterval, formatDate, formatDateTime, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Inspection binder" };

const { pmTasks, workOrders, documents, assets } = schema;

// Everything an inspector or insurer asks for, one building at a time: each
// required inspection, when it was last done, when it is next due, and the
// reports on file. Made to be printed or saved as a PDF.
export default async function BinderPage({ searchParams }: { searchParams: Promise<{ building?: string }> }) {
  const { org } = await requireTab("compliance");
  const db = await getDb();
  const today = todayIn(org.timezone);
  const [tasks, locs] = await Promise.all([
    db
      .select({ t: pmTasks, asset: assets.name })
      .from(pmTasks)
      .leftJoin(assets, eq(assets.id, pmTasks.assetId))
      .where(and(eq(pmTasks.orgId, org.id), eq(pmTasks.compliance, true), eq(pmTasks.active, true)))
      .orderBy(asc(pmTasks.title)),
    locationOptions(org.id),
  ]);
  const ids = tasks.map(({ t }) => t.id);
  const visits = ids.length
    ? await db
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.orgId, org.id), inArray(workOrders.pmTaskId, ids), eq(workOrders.status, "done")))
        .orderBy(desc(workOrders.completedAt))
    : [];
  const reports = visits.length
    ? await db
        .select()
        .from(documents)
        .where(and(eq(documents.orgId, org.id), eq(documents.kind, "report"), inArray(documents.workOrderId, visits.map((v) => v.id))))
        .orderBy(desc(documents.createdAt))
    : [];
  const rootOf = (id: string | null) => {
    const l = locs.find((x) => x.id === id);
    return l ? (l.parentId ? (locs.find((x) => x.id === l.parentId) ?? l) : l) : null;
  };
  const NONE = "none";
  const buildings = [
    ...locs.filter((l) => !l.parentId).map((l) => ({ id: l.id, name: l.name })),
    { id: NONE, name: "No building chosen" },
  ]
    .map((b) => ({ ...b, tasks: tasks.filter(({ t }) => (rootOf(t.locationId)?.id ?? NONE) === b.id) }))
    .filter((b) => b.tasks.length);
  const wanted = (await searchParams).building;
  const shown = buildings.filter((b) => !wanted || b.id === wanted);
  const day = (d: Date) => formatDateTime(d, org.timezone).split(",").slice(0, 2).join(",");

  return (
    <>
      <div className="no-print">
        <PageHeader
          title="Inspection binder"
          subtitle="Every required inspection, when it was last done and the reports on file. Print it or save it as a PDF."
          back={{ href: "/upkeep", label: "Recurring work" }}
          action={<PrintButton />}
        />
        {buildings.length > 1 && (
          <div className="mb-4 flex gap-2 overflow-x-auto" role="group" aria-label="Building" data-binder-buildings>
            {[{ id: "", name: "All buildings" }, ...buildings].map((b) => (
              <Link
                key={b.id}
                href={b.id ? `/upkeep/binder?building=${b.id}` : "/upkeep/binder"}
                aria-current={(wanted ?? "") === b.id ? "true" : undefined}
                className={`shrink-0 rounded-lg border px-3 py-2 text-sm font-semibold ${(wanted ?? "") === b.id ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
              >
                {b.name}
              </Link>
            ))}
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <Empty title="No inspections set up yet">Add the inspections each building needs under Recurring work, and they will be listed here.</Empty>
      ) : (
        <div className="space-y-8" data-binder>
          {shown.map((b) => (
            <section key={b.id} data-binder-building={b.name} className="break-after-page">
              <h2 className="text-lg font-bold text-slate-900">{b.name}</h2>
              <p className="mb-3 text-sm text-slate-500">
                {org.name} · Inspection record as of {formatDate(today)}
              </p>
              <Card className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-500">
                    <tr className="border-b border-slate-200">
                      <th className="px-4 py-2 font-semibold">Inspection</th>
                      <th className="px-2 py-2 font-semibold">Last done</th>
                      <th className="px-2 py-2 font-semibold">Next due</th>
                      <th className="px-4 py-2 font-semibold">Reports on file</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 align-top">
                    {b.tasks.map(({ t, asset }) => {
                      const mine = visits.filter((v) => v.pmTaskId === t.id);
                      const last = mine[0];
                      const files = reports.filter((r) => mine.some((v) => v.id === r.workOrderId));
                      const state = t.nextDueDate < today ? "Overdue" : t.nextDueDate <= addDays(today, 30) ? "Due soon" : "Current";
                      return (
                        <tr key={t.id} data-binder-row={t.title}>
                          <td className="px-4 py-2.5">
                            <span className="font-semibold text-slate-900">{t.title}</span>
                            <span className="block text-xs text-slate-500">
                              {[t.authority ?? "Required", describeInterval(t.intervalValue, t.intervalUnit), asset].filter(Boolean).join(" · ")}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-2 py-2.5 text-slate-800">{last ? day(last.completedAt ?? last.createdAt) : "Not recorded"}</td>
                          <td className="whitespace-nowrap px-2 py-2.5">
                            <span className="text-slate-800">{formatDate(t.nextDueDate)}</span>
                            <span className={`block text-xs font-semibold ${state === "Overdue" ? "text-red-700" : state === "Due soon" ? "text-amber-800" : "text-emerald-700"}`}>{state}</span>
                          </td>
                          <td className="px-4 py-2.5">
                            {files.length === 0 ? (
                              <span className={t.requiresDocument && last ? "font-semibold text-amber-800" : "text-slate-500"}>None on file</span>
                            ) : (
                              <ul className="space-y-0.5">
                                {files.slice(0, 6).map((f) => (
                                  <li key={f.id}>
                                    <a href={`/docs/${f.id}`} target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">{f.filename}</a>
                                    <span className="text-xs text-slate-500"> · filed {day(f.createdAt)}</span>
                                  </li>
                                ))}
                                {files.length > 6 && <li className="text-xs text-slate-500">and {files.length - 6} older</li>}
                              </ul>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
