import { ActionMenu } from "@/components/action-menu";
import { HealthOverview } from "@/components/health-overview";
import { fleetRecords } from "@/lib/unit-records";
import { snapshot } from "@/lib/repair";
import { todayIn } from "@/lib/dates";
import { ResearchControls } from "@/components/equipment-research";
import Link from "next/link";
import { and, eq, ilike, or } from "drizzle-orm";
import { AssetRow } from "@/components/asset-row";
import { Fold } from "@/components/fold";
import { LocationOptions } from "@/components/location-options";
import { Card, Empty, Field, PageHeader, Tag, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { pilotScope } from "@/lib/assist-pilot";
import { inventoryScope } from "@/lib/inventory";
import { requireTab } from "@/lib/auth";
import { CAPTURE_KINDS, captureKind, summary } from "@/lib/capture";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Equipment" };

const { assets } = schema;

const SORTS = [
  { key: "type", label: "Type, then name" },
  { key: "name", label: "Name (A to Z)" },
  { key: "location", label: "Location" },
  { key: "newest", label: "Newest added" },
  { key: "oldest", label: "Oldest installed" },
] as const;
type Sort = (typeof SORTS)[number]["key"];

export default async function AssetsPage({ searchParams }: { searchParams: Promise<{ q?: string; type?: string; at?: string; sort?: string; show?: string; kind?: string }> }) {
  const session = await requireTab("assets");
  const { org, hidden, user } = session;
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 100);
  const sort: Sort = SORTS.find((s) => s.key === sp.sort)?.key ?? "type";
  const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const db = await getDb();
  const [all, locs] = await Promise.all([db.select().from(assets).where(eq(assets.orgId, org.id)), locationOptions(org.id)]);
  const matched = q
    ? new Set(
        (
          await db
            .select({ id: assets.id })
            .from(assets)
            .where(
              and(
                eq(assets.orgId, org.id),
                or(ilike(assets.name, like), ilike(assets.category, like), ilike(assets.model, like), ilike(assets.manufacturer, like), ilike(assets.serialNumber, like), ilike(assets.code, like)),
              ),
            )
        ).map((r) => r.id),
      )
    : null;
  const loc = new Map(locs.map((l) => [l.id, l]));
  const at = sp.at && loc.has(sp.at) ? sp.at : "";
  // a building also covers the rooms inside it
  const inPlace = (id: string | null) => !at || id === at || (!!id && loc.get(id)?.parentId === at);
  const types = [...new Set(all.map((a) => a.category))].sort();
  const type = sp.type && types.includes(sp.type) ? sp.type : "";
  const retired = sp.show === "retired";
  // extinguishers and shutoffs are assets too, with a quick way to see only them
  const quick = CAPTURE_KINDS.filter((k) => k.home === "asset");
  const kind = quick.find((k) => k.id === sp.kind)?.id ?? "";
  const rows = all.filter((a) => (!matched || matched.has(a.id)) && (!type || a.category === type) && (!kind || a.kind === kind) && inPlace(a.locationId) && (retired ? a.status === "retired" : sp.show === "all" || a.status === "active"));
  const place = (id: string | null) => (id ? (loc.get(id)?.label ?? "") : "");
  const building = (id: string | null) => {
    const l = id ? loc.get(id) : undefined;
    return l ? (l.parentId ? (loc.get(l.parentId)?.name ?? l.name) : l.name) : "No location set";
  };
  const byName = (a: (typeof rows)[number], b: (typeof rows)[number]) => a.name.localeCompare(b.name, undefined, { numeric: true });
  rows.sort(
    sort === "name"
      ? byName
      : sort === "newest"
        ? (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
        : sort === "oldest"
          ? (a, b) => (a.installDate ?? "9999").localeCompare(b.installDate ?? "9999") || byName(a, b)
          : sort === "location"
            ? (a, b) => building(a.locationId).localeCompare(building(b.locationId)) || place(a.locationId).localeCompare(place(b.locationId)) || byName(a, b)
            : (a, b) => a.category.localeCompare(b.category) || byName(a, b),
  );
  const groupOf = sort === "type" ? (a: (typeof rows)[number]) => a.category : sort === "location" ? (a: (typeof rows)[number]) => building(a.locationId) : () => "";
  const equipment=rows.filter(a=>!a.kind);
  const activeUnits = equipment.filter(a=>a.status==="active");
  const records = !hidden.includes("work-orders") && !hidden.includes("invoices") && activeUnits.length
    ? await fleetRecords(org.id, activeUnits.map(a=>a.id), org.timezone) : null;
  const today = todayIn(org.timezone);
  const healthRows = records && activeUnits.map((a) => {
    const { id, name, label, upper, band, loss, critical, rating } = snapshot(a, records.get(a.id) ?? [], today);
    return { id, name, label, upper, band, loss, critical, rating, place: place(a.locationId) || "No location" };
  });
  const urgentUnits = healthRows?.filter((a) => a.critical || a.band === "Review").length ?? 0;
  const ready=equipment.filter(a=>a.manufacturer?.trim()&&a.model?.trim()).length;
  const groups = new Map<string, typeof rows>();
  for (const a of rows) groups.set(groupOf(a), [...(groups.get(groupOf(a)) ?? []), a]);
  const advanced = !!(type || at || kind || sp.show || sort !== "type");
  const filtered = !!q || advanced;
  const hiddenCount = all.filter((a) => a.status === "retired").length;

  return (
    <>
      <PageHeader
        title="Equipment"
        subtitle={`${rows.length} ${rows.length === 1 ? "item" : "items"}${filtered && rows.length !== all.length ? ` of ${all.length}` : ""}`}
        action={
          <>
            <ActionMenu label="Tools">
              {pilotScope(session) && <Link href="/assist">Assist pilot</Link>}
              {inventoryScope(session) && <Link href="/inventory">Inventory</Link>}
              {!hidden.includes("map") && <Link href="/map?type=asset" data-on-map>View on map</Link>}
              <Link href="/assets/labels">Print QR labels</Link>
            </ActionMenu>
            <Link href={`/assets/new${at ? `?at=${at}` : ""}`} data-add-equipment className={buttonClass}>Add equipment</Link>
          </>
        }
      />
      <form key={JSON.stringify(sp)} className="mb-4 space-y-2" role="search" data-asset-filters>
        {kind && <input type="hidden" name="kind" value={kind} />}
        <div className="flex items-center gap-2">
          <input aria-label="Search" name="q" defaultValue={q} placeholder="Name, model, serial or label" className={inputClass+" min-w-0"} />
          <button type="submit" className={buttonClass}>Search</button>
          {q && !advanced && <Link href="/assets" className="text-sm font-medium text-brand">Clear</Link>}
        </div>
        <details open={advanced}>
          <summary className="cursor-pointer py-2 font-semibold text-sm text-brand">Filter and sort{kind ? " · " + quick.find((k) => k.id === kind)?.plural : ""}</summary>
          <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm" data-quick-kinds>
            {quick.map((k) => {
              const n = all.filter((a) => a.kind === k.id && a.status === "active").length;
              return (
                <span key={k.id} className="flex items-center gap-2">
                  <Link href={kind === k.id ? "/assets" : `/assets?kind=${k.id}`} data-kind-chip={k.id} className={`font-medium hover:underline ${kind === k.id ? "text-slate-900 underline" : "text-brand"}`}>
                    {k.plural} ({n})
                  </Link>
                </span>
              );
            })}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
            <Field label="Type">
              <select name="type" defaultValue={type} className={inputClass}>
                <option value="">All types</option>
                {types.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="Location">
              <select name="at" defaultValue={at} className={inputClass}>
                <option value="">Everywhere</option>
                <LocationOptions locations={locs} />
              </select>
            </Field>
            <Field label="Sort by">
              <select name="sort" defaultValue={sort} className={inputClass}>
                {SORTS.map((s) => (
                  <option key={s.key} value={s.key}>{s.label}</option>
                ))}
              </select>
            </Field>
            <div className="flex items-center gap-3">
              <button type="submit" className={secondaryButtonClass}>Show</button>
              {advanced && (
                <Link href="/assets" className="text-sm font-medium text-brand hover:underline">Clear</Link>
              )}
            </div>
            {hiddenCount > 0 && (
              <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2 lg:col-span-4">
                <input type="checkbox" name="show" value="all" defaultChecked={sp.show === "all"} className="h-4 w-4 rounded border-slate-300" />
                Include {hiddenCount} retired
              </label>
            )}
          </div>
        </details>
      </form>
      {(records || (user.role === "admin" && equipment.length > 0)) && (
        <details className="mb-5 rounded-xl border border-slate-200 bg-white px-4" key={"health:" + JSON.stringify(sp)}>
          <summary className="py-3 font-semibold text-slate-800">
            {records ? "Equipment health" : "Equipment details"}{user.role === "admin" && equipment.length > 0 ? " and research" : ""}
            {urgentUnits > 0 && <span className="ml-2 text-sm font-semibold text-red-700">{urgentUnits} to review</span>}
          </summary>
          {healthRows && <HealthOverview rows={healthRows} />}
          {user.role==="admin"&&equipment.length>0&&!records&&<div className="mb-4 rounded-2xl bg-brand-dark p-5 text-white">
            <h2 className="text-xl font-semibold tracking-tight">{equipment.length} equipment units</h2>
            <div className="my-3 h-2.5 overflow-hidden rounded-full bg-amber-300"><div className="h-full rounded-full bg-emerald-300" style={{width:`${100*ready/equipment.length}%`}}/></div>
            <div className="flex justify-between gap-2 text-sm"><span className="text-emerald-100">{ready} ready to research</span><span className="text-amber-100">{equipment.length-ready} missing details</span></div>
          </div>}
          {user.role === "admin" && equipment.length>0 && (
            <ResearchControls key={"research:"+JSON.stringify(sp)} bulk enabled={!!process.env.ANTHROPIC_API_KEY}
              units={equipment.map(({ id, name, manufacturer, model }) => ({ id, name, manufacturer, model }))} />
          )}
        </details>
      )}
      {rows.length === 0 ? (
        <Empty title={filtered ? "No matches" : "No equipment yet"}>
          {filtered ? "Try a different search or clear the filters." : "Start with the expensive things: HVAC units, water heaters, the roof, AV gear."}
        </Empty>
      ) : (
        <div className="space-y-5">
          {[...groups].map(([group, items]) => {
            // a type spread over several buildings gets a fold per building
            const inner = new Map<string, typeof items>();
            if (sort === "type") for (const a of items) inner.set(building(a.locationId), [...(inner.get(building(a.locationId)) ?? []), a]);
            const split = inner.size > 1;
            const list = (rows: typeof items) => (
              <Card className="divide-y divide-slate-100 overflow-hidden">
                {rows.map((a) => (
                  <AssetRow
                    key={a.id}
                    photo={a.photo}
                    id={a.id}
                    name={a.name}
                    sub={[sort === "type" ? null : a.category, place(a.locationId) || null, captureKind(a.kind) ? summary(captureKind(a.kind)!, a.details) : [a.manufacturer, a.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") || "No location set"}
                    right={
                      <>
                        {a.status === "retired" && <Tag>Retired</Tag>}
                        <span className="font-mono text-xs text-slate-400">{a.code}</span>
                      </>
                    }
                  />
                ))}
              </Card>
            );
            if (!group) return <section key="all">{list(items)}</section>;
            return (
              <div key={group} data-group={group}>
                <Fold id={`assets:${sort}:${group}`} title={group} count={items.length}>
                  {split ? (
                    <div className="space-y-3 border-l-2 border-slate-200 pl-3 sm:pl-4">
                      {[...inner].sort(([x], [y]) => Number(x === "No location set") - Number(y === "No location set") || x.localeCompare(y, undefined, { numeric: true })).map(([b, rows]) => (
                        <div key={b} data-subgroup={b}>
                          <Fold id={`assets:${sort}:${group}:${b}`} title={b} count={rows.length} level={2}>
                            {list(rows)}
                          </Fold>
                        </div>
                      ))}
                    </div>
                  ) : (
                    list(items)
                  )}
                </Fold>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
