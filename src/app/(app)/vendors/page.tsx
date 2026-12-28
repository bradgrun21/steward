import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { Card, Empty, Field, PageHeader, Tag, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Vendors" };

const TRADE_COLORS: Record<string, string> = {
  HVAC: "bg-sky-100 text-sky-900",
  Plumbing: "bg-cyan-100 text-cyan-900",
  Electrical: "bg-amber-100 text-amber-900",
  "Fire & life safety": "bg-red-100 text-red-900",
  Roofing: "bg-stone-200 text-stone-800",
  "Audio / video / lighting": "bg-violet-100 text-violet-900",
  Kitchen: "bg-orange-100 text-orange-900",
  Grounds: "bg-emerald-100 text-emerald-900",
  Vehicles: "bg-indigo-100 text-indigo-900",
  "Furniture & fixtures": "bg-rose-100 text-rose-900",
};
const EXTRA_COLORS = ["bg-teal-100 text-teal-900", "bg-fuchsia-100 text-fuchsia-900", "bg-lime-100 text-lime-900", "bg-pink-100 text-pink-900"];

/** The same colour for a trade every time, so the list can be scanned by colour. */
function tradeColor(trade: string): string {
  if (TRADE_COLORS[trade]) return TRADE_COLORS[trade];
  if (trade === "Other") return "bg-slate-200 text-slate-800";
  let n = 0;
  for (const ch of trade) n = (n * 31 + ch.charCodeAt(0)) % 997;
  return EXTRA_COLORS[n % EXTRA_COLORS.length];
}

export default async function VendorsPage({ searchParams }: { searchParams: Promise<{ q?: string; trade?: string; site?: string; show?: string }> }) {
  const { org, user } = await requireTab("vendors");
  const sp = await searchParams;
  const db = await getDb();
  const [all, locs] = await Promise.all([
    db.select().from(schema.vendors).where(eq(schema.vendors.orgId, org.id)).orderBy(asc(schema.vendors.name)),
    locationOptions(org.id),
  ]);
  const sites = locs.filter((l) => !l.parentId);
  const trades = [...new Set(all.flatMap((v) => v.trades))].sort();
  const trade = sp.trade && trades.includes(sp.trade) ? sp.trade : "";
  const site = sp.site && sites.some((l) => l.id === sp.site) ? sp.site : "";
  const show = ["preferred", "text", "inactive", "everyone"].includes(sp.show ?? "") ? sp.show! : "";
  const words = (sp.q ?? "").toLowerCase().trim().slice(0, 100).split(/\s+/).filter(Boolean);
  const digits = (sp.q ?? "").replace(/\D/g, "");
  const rows = all.filter((v) => {
    const text = `${v.name} ${v.contactName ?? ""} ${v.email ?? ""} ${v.phone ?? ""} ${v.trades.join(" ")} ${v.notes ?? ""}`.toLowerCase();
    return (
      (words.every((w) => text.includes(w)) || (digits.length >= 4 && (v.phone ?? "").replace(/\D/g, "").includes(digits))) &&
      (!trade || v.trades.includes(trade)) &&
      // a vendor with no sites ticked covers every site
      (!site || v.siteIds.length === 0 || v.siteIds.includes(site)) &&
      (show === "inactive" ? !v.active : show === "everyone" ? true : v.active) &&
      (show !== "preferred" || v.preferred) &&
      (show !== "text" || !!v.smsConsentAt)
    );
  });
  const filtered = !!(words.length || trade || site || show);
  const inactive = all.filter((v) => !v.active).length;
  return (
    <>
      <PageHeader
        title="Vendors"
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/vendors/new" className={buttonClass}>Add vendor</Link>
            {user.role === "admin" && <Link href="/vendors/hours" className={secondaryButtonClass}>Office hours</Link>}
            {user.role === "admin" && <Link href="/vendors/import" className={secondaryButtonClass}>Import from a spreadsheet</Link>}
          </div>
        }
      />
      {all.length > 0 && (
        <form key={JSON.stringify(sp)} role="search" data-vendor-filters className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto] lg:items-end">
          <Field label="Search">
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Name, contact, phone or email" className={inputClass} />
          </Field>
          <Field label="Trade">
            <select name="trade" defaultValue={trade} className={inputClass}>
              <option value="">All trades</option>
              {trades.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="Site">
            <select name="site" defaultValue={site} className={inputClass}>
              <option value="">All sites</option>
              {sites.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Show">
            <select name="show" defaultValue={show} className={inputClass}>
              <option value="">Active vendors</option>
              <option value="preferred">Preferred only</option>
              <option value="text">Agreed to texts</option>
              {inactive > 0 && <option value="inactive">No longer used ({inactive})</option>}
              {inactive > 0 && <option value="everyone">Everyone</option>}
            </select>
          </Field>
          <div className="flex items-center gap-3">
            <button type="submit" className={secondaryButtonClass}>Show</button>
            {filtered && (
              <Link href="/vendors" className="text-sm font-medium text-brand hover:underline">Clear</Link>
            )}
          </div>
          <p className="text-sm text-slate-600 sm:col-span-2 lg:col-span-5" data-vendor-count>
            {rows.length} vendor{rows.length === 1 ? "" : "s"}
            {filtered && ` of ${all.length}`}
          </p>
        </form>
      )}
      {rows.length === 0 ? (
        <Empty title={all.length ? "No matches" : "No vendors yet"}>{all.length ? "Try a different search or clear the filters." : "Add your HVAC, plumbing, electrical and refrigeration contractors first."}</Empty>
      ) : (
        <Card className="divide-y divide-slate-100 overflow-hidden">
          {rows.map((v) => (
            <Link key={v.id} href={`/vendors/${v.id}`} data-vendor={v.name} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50">
              <div className="min-w-0">
                <p className={`truncate font-semibold ${v.active ? "text-slate-900" : "text-slate-400 line-through"}`}>{v.name}</p>
                <p className="mt-1 flex flex-wrap items-center gap-1.5" data-trade-tags>
                  {v.trades.slice(0, 1).map((t) => (
                    <span key={t} data-main-trade className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tradeColor(t)}`}>{t}</span>
                  ))}
                  {v.trades.slice(1, 4).map((t) => (
                    <span key={t} className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-600">{t}</span>
                  ))}
                  {v.trades.length > 4 && <span className="text-xs text-slate-500">+{v.trades.length - 4} more</span>}
                </p>
                <p className="truncate text-sm text-slate-500">{[v.contactName, v.phone, v.email].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="flex shrink-0 gap-1">
                {v.preferred && <Tag>Preferred</Tag>}
                {!v.email && v.active && <Tag>No email</Tag>}
              </div>
            </Link>
          ))}
        </Card>
      )}
    </>
  );
}
