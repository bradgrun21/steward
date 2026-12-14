import { and, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { addPoint, deleteItem, removePoint, saveItem } from "@/app/actions/price-book";
import { ActionForm, Submit } from "@/components/action-form";
import { PriceItemFields } from "@/components/price-item-fields";
import { Card, Detail, Field, PageHeader, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireSiteAdmin } from "@/lib/auth";
import { ASSET_CATEGORIES } from "@/lib/constants";
import { formatDate, todayIn } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { priceStats } from "@/lib/price-book";
import { EXTRA_TRADES, PRICE_SOURCES, SOURCE_LABEL, UNIT_LABEL, withFee } from "@/lib/price-units";

export const metadata = { title: "Price book item" };

const { priceItems, pricePoints, organizations } = schema;

export default async function PriceItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { org, home } = await requireSiteAdmin();
  const owner = home ?? org;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = await getDb();
  const [item] = await db.select().from(priceItems).where(and(eq(priceItems.id, id), eq(priceItems.orgId, owner.id)));
  if (!item) notFound();
  const points = await db
    .select({ p: pricePoints, client: organizations.name })
    .from(pricePoints)
    .leftJoin(organizations, eq(organizations.id, pricePoints.clientOrgId))
    .where(eq(pricePoints.itemId, item.id))
    .orderBy(desc(pricePoints.pricedOn), desc(pricePoints.createdAt));
  const today = todayIn(owner.timezone);
  const s = priceStats(points.map((x) => x.p), today);
  const fee = owner.feePercent;
  const trades = [...new Set([item.trade, ...ASSET_CATEGORIES, ...EXTRA_TRADES])].sort();
  const range = (lo: number | null, hi: number | null) => (lo === null || hi === null ? "—" : lo === hi ? dollars(lo) : `${dollars(lo)} – ${dollars(hi)}`);

  return (
    <>
      <PageHeader title={item.name} subtitle={`${item.trade} · ${UNIT_LABEL[item.unit]}`} back={{ href: "/price-book", label: "Price book" }} />
      <Card className="mb-6 grid gap-4 p-5 sm:grid-cols-4">
        <Detail label="Vendor price">{range(s.low, s.high)}</Detail>
        <Detail label="Typical">{s.typical === null ? "—" : dollars(s.typical)}</Detail>
        <Detail label={`Quote range, with ${fee}% fee`}>
          <span className="font-semibold">{range(s.low === null ? null : withFee(s.low, fee), s.high === null ? null : withFee(s.high, fee))}</span>
          {s.count > 0 && <span className="ml-1 text-xs text-slate-500">estimate</span>}
        </Detail>
        <Detail label="Based on">
          {s.count} of {s.total} price{s.total === 1 ? "" : "s"}
          {s.old && " (all older than 24 months)"}
          {s.stale && s.total > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Out of date</span>}
        </Detail>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="overflow-hidden">
          <h2 className="px-5 pt-4 font-semibold text-slate-900">Prices on file</h2>
          {points.length === 0 && <p className="px-5 py-4 text-sm text-slate-500">None yet. Add one, or match a bill line to this item.</p>}
          <ul className="mt-2 divide-y divide-slate-100">
            {points.map(({ p, client }) => (
              <li key={p.id} data-point className="flex items-center justify-between gap-3 px-5 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">
                    {dollars(p.cents)} <span className="font-normal text-slate-500">· {formatDate(p.pricedOn)}</span>
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    {[p.vendorName ?? "Vendor not recorded", SOURCE_LABEL[p.source], client ? `billed to ${client}` : null, p.note].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <ActionForm action={removePoint.bind(null, p.id)}>
                  <Submit variant="link-danger">Remove</Submit>
                </ActionForm>
              </li>
            ))}
          </ul>
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Add a price</h2>
            <ActionForm key={points.length} action={addPoint.bind(null, item.id)} className="mt-3 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Price ($)">
                  <input name="amount" inputMode="decimal" required className={inputClass} />
                </Field>
                <Field label="Date">
                  <input name="date" type="date" defaultValue={today} max={today} className={inputClass} />
                </Field>
                <Field label="Vendor">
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
              <Field label="Note" hint="Optional.">
                <input name="note" maxLength={300} className={inputClass} />
              </Field>
              <Submit>Add price</Submit>
            </ActionForm>
          </Card>
          <Card className="p-5">
            <h2 className="font-semibold text-slate-900">Item details</h2>
            <ActionForm action={saveItem.bind(null, item.id)} className="mt-3 space-y-3">
              <PriceItemFields item={item} trades={trades} />
              <Field label="Notes" hint="What is and isn't included, sizes, anything that changes the price.">
                <textarea name="notes" rows={2} maxLength={500} defaultValue={item.notes ?? ""} className={inputClass} />
              </Field>
              <Submit variant="secondary">Save</Submit>
            </ActionForm>
            <form action={deleteItem.bind(null, item.id)} className="mt-4 border-t border-slate-100 pt-3">
              <button className="text-sm font-medium text-red-700 hover:underline">Delete this item and its prices</button>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
