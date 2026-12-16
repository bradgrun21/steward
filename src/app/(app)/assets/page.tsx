import Link from "next/link";
import { and, eq, ilike, or } from "drizzle-orm";
import { Fold } from "@/components/fold";
import { LocationOptions } from "@/components/location-options";
import { Card, Empty, Field, PageHeader, Tag, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { CAPTURE_KINDS, captureKind, summary } from "@/lib/capture";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Assets" };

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
  const { org, hidden } = await requireTab("assets");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 100);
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
  const groups = new Map<string, typeof rows>();
  for (const a of rows) groups.set(groupOf(a), [...(groups.get(groupOf(a)) ?? []), a]);
  const filtered = !!(q || type || at || kind || sp.show || sp.sort);
  const hiddenCount = all.filter((a) => a.status === "retired").length;

  return (
    <>
      <PageHeader
        title="Assets"
        subtitle={`${rows.length} ${rows.length === 1 ? "item" : "items"}${filtered && rows.length !== all.length ? ` of ${all.length}` : ""}`}
        action={
          <>
            {!hidden.includes("map") && (
              <Link href="/map?type=asset" data-on-map className={secondaryButtonClass}>View on map</Link>
            )}
            <Link href="/assets/labels" className={secondaryButtonClass}>Print QR labels</Link>
            <Link href="/assets/new" className={secondaryButtonClass}>Add asset</Link>
            <Link href="/assets/scan" className={buttonClass}>Scan a nameplate</Link>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm" data-quick-kinds>
        {quick.map((k) => {
          const n = all.filter((a) => a.kind === k.id && a.status === "active").length;
          return (
            <span key={k.id} className="flex items-center gap-2">
              <Link href={kind === k.id ? "/assets" : `/assets?kind=${k.id}`} data-kind-chip={k.id} className={`font-medium hover:underline ${kind === k.id ? "text-slate-900 underline" : "text-brand"}`}>
                {k.plural} ({n})
              </Link>
              <Link href={`/assets/quick?kind=${k.id}${at ? `&at=${at}` : ""}`} data-quick-add={k.id} className="rounded-md border border-slate-300 px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Add from a photo
              </Link>
            </span>
          );
        })}
      </div>
      <form key={JSON.stringify(sp)} className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto] lg:items-end" role="search" data-asset-filters>
        {kind && <input type="hidden" name="kind" value={kind} />}
        <Field label="Search">
          <input name="q" defaultValue={q} placeholder="Name, model, serial or label code" className={inputClass} />
        </Field>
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
          {filtered && (
            <Link href="/assets" className="text-sm font-medium text-brand hover:underline">Clear</Link>
          )}
        </div>
        {hiddenCount > 0 && (
          <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2 lg:col-span-5">
            <input type="checkbox" name="show" value="all" defaultChecked={sp.show === "all"} className="h-4 w-4 rounded border-slate-300" />
            Include {hiddenCount} retired
          </label>
        )}
      </form>
      {rows.length === 0 ? (
        <Empty title={filtered ? "No matches" : "No assets yet"}>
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
                  <Link key={a.id} href={`/assets/${a.id}`} data-asset={a.name} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">{a.name}</p>
                      <p className="truncate text-sm text-slate-500">
                        {[sort === "type" ? null : a.category, place(a.locationId) || null, captureKind(a.kind) ? summary(captureKind(a.kind)!, a.details) : [a.manufacturer, a.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") || "No location set"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {a.status === "retired" && <Tag>Retired</Tag>}
                      <span className="font-mono text-xs text-slate-400">{a.code}</span>
                    </div>
                  </Link>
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
