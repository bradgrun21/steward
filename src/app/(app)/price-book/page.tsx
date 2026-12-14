import Link from "next/link";
import { saveItem, setFee } from "@/app/actions/price-book";
import { ActionForm, Submit } from "@/components/action-form";
import { PriceItemFields } from "@/components/price-item-fields";
import { Card, Empty, Field, PageHeader, buttonClass, inputClass } from "@/components/ui";
import { requireSiteAdmin } from "@/lib/auth";
import { ASSET_CATEGORIES } from "@/lib/constants";
import { formatDate, todayIn } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { openLines, priceBook } from "@/lib/price-book";
import { EXTRA_TRADES, PRICE_SOURCES, SOURCE_LABEL, STALE_MONTHS, UNIT_LABEL, withFee } from "@/lib/price-units";

export const metadata = { title: "Price book" };

export default async function PriceBookPage({ searchParams }: { searchParams: Promise<{ trade?: string }> }) {
  const { org, home } = await requireSiteAdmin();
  const owner = home ?? org;
  const today = todayIn(owner.timezone);
  const all = await priceBook(owner.id, today);
  const { total: waiting } = await openLines(1);
  const fee = owner.feePercent;
  const trades = [...new Set(all.map((r) => r.item.trade))].sort();
  const allTrades = [...new Set([...trades, ...ASSET_CATEGORIES, ...EXTRA_TRADES])].sort();
  const picked = (await searchParams).trade;
  const rows = picked && trades.includes(picked) ? all.filter((r) => r.item.trade === picked) : all;
  const stale = all.filter((r) => r.stats.stale && r.stats.total > 0).length;
  const range = (lo: number | null, hi: number | null) => (lo === null || hi === null ? "—" : lo === hi ? dollars(lo) : `${dollars(lo)} – ${dollars(hi)}`);

  return (
    <>
      <PageHeader
        title="Price book"
        subtitle="What work should cost, built from real bills across all your clients. Only you can see this."
        action={
          waiting > 0 ? (
            <Link href="/price-book/match" className={buttonClass}>
              {waiting} bill line{waiting === 1 ? "" : "s"} to match
            </Link>
          ) : undefined
        }
      />
      <div className="mb-5 grid gap-3 sm:grid-cols-4">
        <Tile label="Items" value={String(all.length)} />
        <Tile label="Prices on file" value={String(all.reduce((n, r) => n + r.stats.total, 0))} />
        <Tile label={`No price in ${STALE_MONTHS}+ months`} value={String(stale)} warn={stale > 0} />
        <Tile label="Coordination fee" value={`${fee}%`} />
      </div>

      {trades.length > 1 && (
        <div className="no-print mb-3 flex flex-wrap gap-1.5">
          {[undefined, ...trades].map((t) => (
            <Link
              key={t ?? "all"}
              href={t ? { pathname: "/price-book", query: { trade: t } } : "/price-book"}
              className={`rounded-full border px-3 py-1 text-sm font-medium ${
                (t ?? null) === (picked && trades.includes(picked) ? picked : null) ? "border-brand bg-brand text-white" : "border-slate-300 bg-white text-slate-600"
              }`}
            >
              {t ?? "All trades"}
            </Link>
          ))}
        </div>
      )}

      {rows.length ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[46rem] text-sm">
            <thead className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Item</th>
                <th className="px-3 py-2.5 text-right">Vendor price</th>
                <th className="px-3 py-2.5 text-right">Typical</th>
                <th className="px-3 py-2.5 text-right">Quote range (with {fee}%)</th>
                <th className="px-3 py-2.5">Based on</th>
                <th className="px-4 py-2.5">Last price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ item, stats: s }) => (
                <tr key={item.id} data-item={item.name}>
                  <td className="px-4 py-2.5">
                    <Link href={`/price-book/${item.id}`} className="font-semibold text-slate-900 hover:underline">
                      {item.name}
                    </Link>
                    <span className="block text-xs text-slate-500">
                      {item.trade} · {UNIT_LABEL[item.unit]}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{range(s.low, s.high)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{s.typical === null ? "—" : dollars(s.typical)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                    {range(s.low === null ? null : withFee(s.low, fee), s.high === null ? null : withFee(s.high, fee))}
                    {s.count > 0 && <span className="block text-[11px] font-normal text-slate-500">estimate</span>}
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">
                    {s.total === 0 ? (
                      <span className="text-slate-400">No prices yet</span>
                    ) : (
                      <>
                        {s.count} price{s.count === 1 ? "" : "s"}
                        {s.vendors > 0 && `, ${s.vendors} vendor${s.vendors === 1 ? "" : "s"}`}
                        {s.count < 3 && <span className="block text-xs text-amber-700">Thin: fewer than 3</span>}
                        {s.ignored > 0 && <span className="block text-xs text-slate-500">{s.ignored} far-off price{s.ignored === 1 ? "" : "s"} left out</span>}
                      </>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                    {s.last ? formatDate(s.last) : "—"}
                    {s.stale && s.total > 0 && (
                      <span data-stale className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                        Out of date
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <Empty title="No items yet">
          Add the jobs you quote most often below, or build the book from bills you have already recorded.
        </Empty>
      )}
      <p className="mt-2 text-xs text-slate-500">
        Ranges use prices from the last 24 months. With five or more, a price over double or under half the typical one is left out.
        Quote ranges are vendor price plus your fee, and are estimates until a vendor confirms.
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">Add an item</h2>
          <ActionForm key={all.length} action={saveItem.bind(null, null)} className="mt-3 space-y-3">
            <PriceItemFields trades={allTrades} />
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="A price you know ($)" hint="Optional.">
                <input name="amount" inputMode="decimal" className={inputClass} />
              </Field>
              <Field label="From vendor">
                <input name="vendor" maxLength={120} className={inputClass} />
              </Field>
              <Field label="Source">
                <select name="source" defaultValue="rate_card" className={inputClass}>
                  {PRICE_SOURCES.map((x) => (
                    <option key={x} value={x}>{SOURCE_LABEL[x]}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Submit>Add item</Submit>
          </ActionForm>
        </Card>
        <Card className="h-fit p-5">
          <h2 className="font-semibold text-slate-900">Coordination fee</h2>
          <p className="mt-1 text-sm text-slate-600">Added on top of the vendor&apos;s price when you quote.</p>
          <ActionForm action={setFee} className="mt-3 space-y-3">
            <Field label="Fee (%)">
              <input name="feePercent" inputMode="decimal" required defaultValue={fee} className={inputClass} />
            </Field>
            <Submit variant="secondary">Save</Submit>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

function Tile({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <Card className="px-4 py-3">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`text-2xl font-bold tracking-tight ${warn ? "text-amber-700" : "text-slate-900"}`}>{value}</p>
    </Card>
  );
}
