import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { draftReportNote, saveReportNote } from "@/app/actions/report-note";
import { ActionForm, Submit } from "@/components/action-form";
import { getDb, schema } from "@/db";
import { aiConfigured } from "@/lib/nameplate";
import { PrintButton } from "@/components/print-button";
import { inputClass, secondaryButtonClass } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { monthlyReport } from "@/lib/monthly-report";
import { MONTH, lastFullMonth, monthName, shiftMonth } from "@/lib/report-math";
import { todayIn } from "@/lib/dates";

export const metadata = { title: "Monthly report" };

const money = (n: number) => dollars(Math.round(n * 100));
const SOURCES: Record<string, string> = { text: "By text", public: "From the request page", staff: "Entered by the team", monitor: "From a thermostat alert", pm: "Recurring" };

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-0.5 text-2xl font-bold text-slate-900">{value}</p>
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </div>
  );
}

function Split({ title, rows }: { title: string; rows: { name: string; amount: number; count: number }[] }) {
  if (!rows.length) return null;
  return (
    <div className="break-inside-avoid">
      <h3 className="mb-1 text-sm font-semibold text-slate-900">{title}</h3>
      <table className="w-full text-sm">
        <tbody>
          {rows.slice(0, 8).map((r) => (
            <tr key={r.name} className="border-t border-slate-100">
              <td className="py-1 pr-2 text-slate-700">{r.name}</td>
              <td className="py-1 text-right font-medium tabular-nums text-slate-900">{money(r.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function MonthlyReportPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { org } = await requireAdmin();
  const sp = await searchParams;
  const today = todayIn(org.timezone);
  const latest = lastFullMonth(today);
  const month = sp.m && MONTH.test(sp.m) && sp.m <= today.slice(0, 7) ? sp.m : latest;
  const r = await monthlyReport(org, month);
  const db = await getDb();
  const [note] = await db.select().from(schema.reportNotes).where(and(eq(schema.reportNotes.orgId, org.id), eq(schema.reportNotes.month, month)));
  const s = r.summary;
  const partial = month === today.slice(0, 7);
  const change = s.lastMonth > 0 ? Math.round(((s.spend - s.lastMonth) / s.lastMonth) * 100) : null;
  const quiet = !s.opened && !s.completed && !s.bills;
  // with more than one building, the report is laid out location by location
  const places = s.byLocation.filter((l) => l.name !== "No location").length >= 2;
  const topYear = Math.max(0, ...s.byLocation.map((l) => l.yearToDate));

  return (
    <div data-monthly-report className="mx-auto max-w-3xl">
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={`/reports/monthly?m=${shiftMonth(month, -1)}`} className={secondaryButtonClass} aria-label="Earlier month">←</Link>
          <span className="min-w-36 text-center font-semibold text-slate-900">{monthName(month)}</span>
          {month < today.slice(0, 7) ? (
            <Link href={`/reports/monthly?m=${shiftMonth(month, 1)}`} className={secondaryButtonClass} aria-label="Later month">→</Link>
          ) : (
            <span className={`${secondaryButtonClass} opacity-40`} aria-hidden>→</span>
          )}
        </div>
        <PrintButton />
      </div>
      <p className="no-print mb-4 text-sm text-slate-500">Print it, or choose “Save as PDF” in the print window to send it.</p>

      <div className="no-print mb-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm" data-cover-note>
        <h2 className="font-semibold text-slate-900">Cover note</h2>
        <p className="text-xs text-slate-500">A few sentences for the person who won&apos;t read the tables. It prints at the top of the report.</p>
        <ActionForm key={note?.updatedAt.toISOString() ?? "none"} action={saveReportNote.bind(null, month)} className="mt-2">
          <textarea name="body" rows={note ? 7 : 3} maxLength={4000} defaultValue={note?.body ?? ""} aria-label="Cover note" placeholder="What got done, what it cost, and what needs a decision." className={inputClass} />
          <Submit variant="secondary" className="mt-2">Save note</Submit>
        </ActionForm>
        {aiConfigured() && (
          <ActionForm action={draftReportNote.bind(null, month)} className="mt-2">
            <Submit variant="secondary" confirm={note ? "Replace the note with a new draft?" : undefined}>
              {note ? "Write a new draft" : "Write a draft for me"}
            </Submit>
            <span className="ml-2 text-xs text-slate-500">Drafted by AI from this month&apos;s numbers. Read it before you send it.</span>
          </ActionForm>
        )}
      </div>

      <article className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm print:border-0 print:p-0 print:shadow-none">
        <header className="border-b border-slate-200 pb-4">
          <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">Facilities report</p>
          <h1 className="text-2xl font-bold text-slate-900">{org.name}</h1>
          <p className="text-slate-600">
            {monthName(month)}
            {partial && " (month in progress)"}
          </p>
        </header>

        {note && (
          <section className="mt-4 space-y-2 text-sm leading-relaxed text-slate-800" data-note-printed>
            {note.body.split(/\n\s*\n/).map((para, i) => (
              <p key={i} className="whitespace-pre-wrap">{para}</p>
            ))}
          </section>
        )}

        {quiet && <p className="mt-4 text-sm text-slate-600">Nothing was opened, finished or billed this month.</p>}

        <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Finished" value={String(s.completed)} note={s.visits ? `${s.visits} recurring ${s.visits === 1 ? "visit" : "visits"}` : undefined} />
          <Stat label="New requests" value={String(s.opened)} />
          <Stat label="Still open" value={String(s.carried)} note="at month end" />
          <Stat label="Days to finish" value={s.avgDays === null ? "—" : String(s.avgDays)} note={s.completed ? `${s.sameDay} within a day` : "average"} />
        </section>

        <section className="mt-6 break-inside-avoid">
          <h2 className="mb-2 font-semibold text-slate-900">Spending</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="This month" value={money(s.spend)} note={`${s.bills} ${s.bills === 1 ? "bill" : "bills"}`} />
            <Stat label="Month before" value={money(s.lastMonth)} note={change === null ? undefined : `${change > 0 ? "up" : change < 0 ? "down" : "no change,"} ${change === 0 ? "" : `${Math.abs(change)}%`}`.trim()} />
            <Stat label="Year to date" value={money(s.yearToDate)} />
            {r.utilities !== null && <Stat label="Utilities" value={money(r.utilities)} note="bills ending this month" />}
          </div>
          {s.bills > 0 && (
            <div className={`mt-4 grid gap-5 ${places ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
              <Split title="By type of work" rows={s.byTrade} />
              {!places && <Split title="By building" rows={s.byBuilding} />}
              <Split title="By vendor" rows={s.byVendor} />
            </div>
          )}
        </section>

        {places && (
          <section className="mt-6 break-inside-avoid" data-by-location>
            <h2 className="mb-2 font-semibold text-slate-900">By location</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-1 pr-2 font-semibold">Location</th>
                  <th className="py-1 pr-2 text-right font-semibold">Finished</th>
                  <th className="py-1 pr-2 text-right font-semibold">Still open</th>
                  <th className="py-1 pr-2 text-right font-semibold">This month</th>
                  <th className="py-1 pr-2 text-right font-semibold">Year to date</th>
                  <th className="hidden w-28 py-1 sm:table-cell print:table-cell" aria-hidden />
                </tr>
              </thead>
              <tbody>
                {s.byLocation.map((l) => (
                  <tr key={l.name} className="border-t border-slate-100">
                    <td className="py-1.5 pr-2 font-medium text-slate-900">{l.name}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{l.finished}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{l.open}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{money(l.spend)}</td>
                    <td className="py-1.5 pr-2 text-right font-medium tabular-nums text-slate-900">{money(l.yearToDate)}</td>
                    <td className="hidden py-1.5 sm:table-cell print:table-cell">
                      <div className="h-2 rounded bg-brand print:bg-slate-700" style={{ width: `${topYear > 0 && l.yearToDate > 0 ? Math.max(2, Math.round((l.yearToDate / topYear) * 100)) : 0}%` }} />
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-200 font-semibold text-slate-900">
                  <td className="py-1.5 pr-2">All locations</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{s.completed}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{s.carried}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{money(s.spend)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{money(s.yearToDate)}</td>
                  <td className="hidden sm:table-cell print:table-cell" />
                </tr>
              </tbody>
            </table>
            <p className="mt-1 text-xs text-slate-500">Bars compare year-to-date spending.</p>
          </section>
        )}

        {places &&
          s.byLocation
            .filter((l) => l.finished > 0)
            .map((l) => {
              const here = s.done.filter((j) => (j.building || "No location") === l.name);
              return (
                <section key={l.name} className="mt-6 break-inside-avoid" data-location-page>
                  <h2 className="mb-1 flex items-baseline justify-between gap-3 font-semibold text-slate-900">
                    <span>{l.name}</span>
                    <span className="text-sm font-medium text-slate-600">
                      {l.finished} finished{l.spend > 0 ? ` · ${money(l.spend)}` : ""}
                    </span>
                  </h2>
                  <table className="w-full text-sm">
                    <tbody>
                      {here.slice(0, 25).map((j) => (
                        <tr key={j.id} className="break-inside-avoid border-t border-slate-100 align-top">
                          <td className="w-28 py-1.5 pr-2 text-slate-500">{formatDate(j.closed)}</td>
                          <td className="py-1.5 pr-2">
                            <Link href={`/work-orders/${j.id}`} className="font-medium text-slate-900 hover:underline">{j.title}</Link>
                            <span className="block text-xs text-slate-500">{[j.vendor, j.required ? "Required inspection" : j.recurring ? "Recurring" : null].filter(Boolean).join(" · ")}</span>
                          </td>
                          <td className="py-1.5 text-right font-medium tabular-nums text-slate-900">{j.billed !== null ? money(j.billed) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {here.length > 25 && <p className="mt-1 text-xs text-slate-500">And {here.length - 25} more.</p>}
                </section>
              );
            })}

        {!places && s.done.length > 0 && (
          <section className="mt-6">
            <h2 className="mb-2 font-semibold text-slate-900">What was done</h2>
            <table className="w-full text-sm">
              <tbody>
                {s.done.slice(0, 40).map((j) => (
                  <tr key={j.id} className="break-inside-avoid border-t border-slate-100 align-top">
                    <td className="py-1.5 pr-2 text-slate-500">{formatDate(j.closed)}</td>
                    <td className="py-1.5 pr-2">
                      <Link href={`/work-orders/${j.id}`} className="font-medium text-slate-900 hover:underline">{j.title}</Link>
                      <span className="block text-xs text-slate-500">{[j.building, j.vendor, j.required ? "Required inspection" : j.recurring ? "Recurring" : null].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className="py-1.5 text-right font-medium tabular-nums text-slate-900">{j.billed !== null ? money(j.billed) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {s.done.length > 40 && <p className="mt-1 text-xs text-slate-500">And {s.done.length - 40} more.</p>}
          </section>
        )}

        {s.requests.length > 0 && (
          <section className="mt-6 break-inside-avoid">
            <h2 className="mb-1 font-semibold text-slate-900">How requests came in</h2>
            <p className="text-sm text-slate-700">{s.requests.map((q) => `${SOURCES[q.name] ?? q.name}: ${q.count}`).join(" · ")}</p>
          </section>
        )}

        {s.oldest.length > 0 && (
          <section className="mt-6 break-inside-avoid">
            <h2 className="mb-1 font-semibold text-slate-900">Longest waiting</h2>
            <ul className="text-sm text-slate-700">
              {s.oldest.map((j) => (
                <li key={j.id} className="border-t border-slate-100 py-1">
                  <Link href={`/work-orders/${j.id}`} className="font-medium text-slate-900 hover:underline">{j.title}</Link>
                  <span className="text-slate-500"> · opened {formatDate(j.opened)}{j.building ? ` · ${j.building}` : ""}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(r.overdue.length > 0 || r.comingUp.length > 0) && (
          <section className="mt-6 break-inside-avoid">
            <h2 className="mb-1 font-semibold text-slate-900">Coming up</h2>
            <p className="mb-1 text-xs text-slate-500">Recurring work and required inspections due in the next 60 days, as of {formatDate(r.today)}.</p>
            <ul className="text-sm">
              {[...r.overdue, ...r.comingUp].slice(0, 20).map((t) => (
                <li key={t.id} className="flex justify-between gap-3 border-t border-slate-100 py-1">
                  <span className="text-slate-800">
                    {t.title}
                    {t.compliance && <span className="text-slate-500"> · required{t.authority ? ` by ${t.authority}` : ""}</span>}
                  </span>
                  <span className={t.nextDueDate < r.today ? "font-semibold text-red-700" : "text-slate-600"}>{t.nextDueDate < r.today ? "Overdue, " : ""}{formatDate(t.nextDueDate)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(r.equipment.pastLife.length > 0 || r.equipment.soon.length > 0 || r.equipment.watch.length > 0) && (
          <section className="mt-6 break-inside-avoid">
            <h2 className="mb-1 font-semibold text-slate-900">Equipment to plan for</h2>
            <ul className="text-sm text-slate-800">
              {r.equipment.pastLife.length > 0 && (
                <li className="border-t border-slate-100 py-1">
                  <span className="font-medium">{r.equipment.pastLife.length} past expected life</span>
                  {r.equipment.pastLife.some((u) => u.replacement) && ` (about ${money(r.equipment.pastLife.reduce((n, u) => n + (u.replacement ?? 0), 0))} to replace)`}: {r.equipment.pastLife.slice(0, 6).map((u) => u.name).join(", ")}
                  {r.equipment.pastLife.length > 6 && ` and ${r.equipment.pastLife.length - 6} more`}
                </li>
              )}
              {r.equipment.soon.length > 0 && (
                <li className="border-t border-slate-100 py-1">
                  <span className="font-medium">{r.equipment.soon.length} due within two years</span>
                  {r.equipment.soon.some((u) => u.replacement) && ` (about ${money(r.equipment.soon.reduce((n, u) => n + (u.replacement ?? 0), 0))})`}: {r.equipment.soon.slice(0, 6).map((u) => `${u.name} (${u.due})`).join(", ")}
                  {r.equipment.soon.length > 6 && ` and ${r.equipment.soon.length - 6} more`}
                </li>
              )}
              {r.equipment.watch.length > 0 && (
                <li className="border-t border-slate-100 py-1">
                  <span className="font-medium">Costing a lot to keep running:</span> {r.equipment.watch.slice(0, 6).map((u) => `${u.name} (${money(u.repairs3)} in three years)`).join(", ")}
                </li>
              )}
            </ul>
          </section>
        )}

        <footer className="mt-6 border-t border-slate-200 pt-3 text-xs text-slate-500">Prepared {formatDate(r.today)}.</footer>
      </article>
    </div>
  );
}
