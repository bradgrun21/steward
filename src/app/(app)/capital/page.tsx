import Link from "next/link";
import { fillTypicalLife } from "@/app/actions/assets";
import { ActionForm, Submit } from "@/components/action-form";
import { PrintButton } from "@/components/print-button";
import { Card, Empty, PageHeader, secondaryButtonClass } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { capitalPlan } from "@/lib/capital";
import { todayIn } from "@/lib/dates";
import { typicalLife } from "@/lib/typical-life";

export const metadata = { title: "Capital plan" };

const usd = (n: number | null) => (n === null ? "" : `$${Math.round(n).toLocaleString("en-US")}`);

export default async function CapitalPage() {
  const { org } = await requireTab("capital");
  const plan = await capitalPlan(org.id, todayIn(org.timezone));
  const noLife = plan.incomplete.filter((r) => r.life === null && typicalLife(r)).length;
  const { totals, buckets, rows, incomplete, year } = plan;
  const shown = buckets[0].total || buckets[0].units.length ? buckets : buckets.slice(1);
  const max = Math.max(1, ...shown.map((b) => b.total));
  const tiles = [
    { k: "Equipment at cost", v: usd(totals.cost), n: `${rows.length + incomplete.length} unit${rows.length + incomplete.length === 1 ? "" : "s"} in service` },
    { k: "Book value today", v: usd(totals.bookValue), n: `${usd(totals.perYear)} depreciation this year` },
    { k: `Due by ${year + 5}`, v: usd(totals.next5), n: `${totals.next5Count} unit${totals.next5Count === 1 ? "" : "s"} at or near end of life` },
    { k: "Suggested yearly reserve", v: usd(totals.reserve), n: `covers everything due through ${year + 10}` },
  ];

  return (
    <>
      <PageHeader
        title="Capital plan"
        subtitle="What your equipment cost, what it's worth on the books today, and what's coming due for replacement."
        action={
          rows.length > 0 && (
            <div className="no-print flex flex-wrap gap-2">
              <PrintButton />
              <a href="/capital/export" className={secondaryButtonClass}>Download fixed-asset list</a>
            </div>
          )
        }
      />
      {rows.length === 0 ? (
        <Empty title="Nothing to forecast yet">
          Give each piece of equipment an install date, an expected life and a replacement cost on its page under Assets. The forecast builds itself from those.
        </Empty>
      ) : (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {tiles.map((t) => (
              <Card key={t.k} className="p-4">
                <p className="text-sm text-slate-500">{t.k}</p>
                <p className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900">{t.v}</p>
                <p className="mt-0.5 text-xs text-slate-500">{t.n}</p>
              </Card>
            ))}
          </div>

          <Card className="break-inside-avoid p-5">
            <h2 className="font-semibold text-slate-900">Replacement cost coming due, by year</h2>
            <p className="mt-0.5 text-sm text-slate-500">From each unit&apos;s install date and expected life. Units often last longer or shorter than expected, so treat the year as a planning date.</p>
            <div className="mt-8 overflow-x-auto">
              <div style={{ minWidth: `${shown.length * 4.25}rem` }}>
                <div role="img" aria-label="Replacement cost by year" className="grid h-48 items-end gap-2 border-b border-slate-300 px-1 sm:gap-3" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
                  {shown.map((b) => (
                    <div key={b.label} className="relative flex h-full items-end" title={`${b.label}: ${usd(b.total)}${b.units.length ? ` (${b.units.join(", ")})` : ""}`}>
                      {b.total > 0 && (
                        <div className={`relative w-full rounded-t ${b.year === null ? "bg-red-700" : "bg-brand"}`} style={{ height: `${Math.max(2, (b.total / max) * 86)}%` }}>
                          <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-xs font-semibold text-slate-900">{usd(b.total)}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <div className="grid gap-2 px-1 pt-1.5 text-center text-xs sm:gap-3" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
                  {shown.map((b) => (
                    <div key={b.label}>
                      <span className={b.year === null ? "font-semibold text-red-700" : "text-slate-600"}>{b.label}</span>
                      {b.units.slice(0, 3).map((u) => (
                        <span key={u} className="line-clamp-2 block break-words text-[11px] leading-tight text-slate-400">{u}</span>
                      ))}
                      {b.units.length > 3 && <span className="block text-[11px] text-slate-400">+{b.units.length - 3} more</span>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Card>

          <Card className="mt-5 p-5">
            <h2 className="font-semibold text-slate-900">Every unit</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Straight-line: cost spread evenly over expected life. Billed work comes from invoices recorded against each unit in the last three years.
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[52rem] text-right text-sm">
                <thead className="text-xs uppercase tracking-wide text-slate-500">
                  <tr className="border-b border-slate-200">
                    <th className="py-2 pr-3 text-left font-semibold">Unit</th>
                    <th className="px-2 py-2 font-semibold">In service</th>
                    <th className="px-2 py-2 font-semibold">Cost</th>
                    <th className="px-2 py-2 font-semibold">Life used</th>
                    <th className="px-2 py-2 font-semibold">Per year</th>
                    <th className="px-2 py-2 font-semibold">Book value</th>
                    <th className="px-2 py-2 font-semibold">Replace</th>
                    <th className="px-2 py-2 font-semibold">Replacement</th>
                    <th className="py-2 pl-2 font-semibold">Billed work, 3 yrs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {rows.map((r) => (
                    <tr key={r.id} className="align-top">
                      <td className="py-2.5 pr-3 text-left">
                        <Link href={`/assets/${r.id}`} className="font-semibold text-slate-900 hover:text-brand hover:underline">{r.name}</Link>
                        <span className="block text-xs text-slate-500">{[r.category, r.location].filter(Boolean).join(" · ")}</span>
                      </td>
                      <td className="px-2 py-2.5">{r.inService}</td>
                      <td className="px-2 py-2.5">
                        {usd(r.cost)}
                        {r.costEstimated && <span className="block text-xs text-amber-800">estimate</span>}
                      </td>
                      <td className="px-2 py-2.5">
                        {r.age} of {r.life} yrs
                        <span className="ml-auto mt-1 block h-1.5 w-24 overflow-hidden rounded bg-slate-200">
                          <span className="block h-full bg-brand" style={{ width: `${Math.min(100, (r.age! / r.life!) * 100)}%` }} />
                        </span>
                      </td>
                      <td className="px-2 py-2.5">{r.overdue ? "$0" : usd(r.perYear)}</td>
                      <td className="px-2 py-2.5">{usd(r.bookValue)}</td>
                      <td className={`px-2 py-2.5 ${r.overdue || r.due! <= year + 2 ? "font-semibold text-red-700" : r.due! <= year + 5 ? "font-semibold text-amber-800" : "text-slate-500"}`}>
                        {r.due}
                        {r.overdue && <span className="block text-xs font-normal">past expected life</span>}
                      </td>
                      <td className="px-2 py-2.5">{usd(r.replacement)}</td>
                      <td className="py-2.5 pl-2">
                        {r.repairs3 > 0 ? usd(r.repairs3) : <span className="text-slate-400">—</span>}
                        {r.flag && (
                          <span data-flag className="block text-xs font-semibold text-red-700">
                            ▲ {Math.round((r.repairs3 / r.replacement!) * 100)}% of replacement: plan to replace
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {totals.estimated > 0 && (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {totals.estimated} unit{totals.estimated === 1 ? " has" : "s have"} no price paid entered, so replacement cost stands in for it and the book value is an estimate. Add the price paid on the unit&apos;s page.
              </p>
            )}
            <p className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">
              <strong>Repair-or-replace flag:</strong> a unit in the last third of its life whose billed work over three years passes 30% of its replacement cost is marked, so the replacement can be planned before the next repair.
            </p>
            <p className="mt-2 text-xs text-slate-500">
              These are planning figures on a straight-line basis. They are not tax depreciation; your accountant decides how equipment is treated for tax.
            </p>
          </Card>
        </>
      )}
      {incomplete.length > 0 && (
        <Card className="no-print mt-5 p-5">
          <h2 className="font-semibold text-slate-900">Not in the forecast yet ({incomplete.length})</h2>
          <p className="mt-0.5 text-sm text-slate-500">These need an install date and an expected life before they can be planned for.</p>
          {noLife > 0 && (
            <div data-fill-life>
            <ActionForm action={fillTypicalLife} className="mt-3">
              <Submit variant="secondary" confirm={`Fill in a typical expected life for ${noLife} unit${noLife === 1 ? "" : "s"}? Units that already have one are not changed.`}>
                Fill in typical life for {noLife} unit{noLife === 1 ? "" : "s"}
              </Submit>
              <p className="mt-1 text-xs text-slate-500">Uses a typical figure for each kind of equipment, such as 15 years for a rooftop unit. It is a starting point, not specific to the model.</p>
            </ActionForm>
            </div>
          )}
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {incomplete.map((r) => (
              <li key={r.id}>
                <Link href={`/assets/${r.id}/edit`} className="font-medium text-brand hover:underline">{r.name}</Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
