import { EquipmentBranch, GroupOrder } from "./equipment-branch";
import { groupEquipment } from "@/lib/equipment-groups";
import { EquipmentSearch, EquipmentSheet } from "./equipment-controls";
import { HealthOverview } from "@/components/health-overview";
import { fleetRecords } from "@/lib/unit-records";
import { snapshot } from "@/lib/repair";
import { todayIn } from "@/lib/dates";
import { ResearchControls } from "@/components/equipment-research";
import Link from "next/link";
import { and, eq, ilike, or } from "drizzle-orm";
import { AssetRow } from "@/components/asset-row";
import { Icon } from "@/components/icon";
import { LocationOptions } from "@/components/location-options";
import { Empty, Field, buttonClass, inputClass } from "@/components/ui";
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

export default async function AssetsPage({ searchParams }: { searchParams: Promise<{ q?: string; type?: string; at?: string; sort?: string; show?: string; kind?: string; rename?: string; view?: string }> }) {
  const session = await requireTab("assets");
  const { org, hidden, user } = session;
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 100);
  const view = sp.view === "list" || sp.view === "building" ? sp.view : "";
  const flat = view === "list";
  const buildingFirst = view === "building";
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
  const show = sp.show === "retired" || sp.show === "all" ? sp.show : "";
  // extinguishers and shutoffs are assets too, with a quick way to see only them
  const quick = CAPTURE_KINDS.filter((k) => k.home === "asset");
  const kind = quick.find((k) => k.id === sp.kind)?.id ?? "";
  const scoped = all.filter((a) => (!matched || matched.has(a.id)) && inPlace(a.locationId)
    && (show === "all" || a.status === (show || "active")));
  const rows = scoped.filter((a) => (!type || a.category === type) && (!kind || a.kind === kind));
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
  const groupOf = (a: (typeof rows)[number]) =>
    sort === "type" ? a.category : sort === "location" ? building(a.locationId) : "";
  const equipment = rows.filter(a => !a.kind);
  const activeUnits = equipment.filter(a => a.status === "active");
  const records = !hidden.includes("work-orders") && !hidden.includes("invoices") && activeUnits.length
    ? await fleetRecords(org.id, activeUnits.map(a => a.id), org.timezone) : null;
  const today = todayIn(org.timezone);
  const healthRows = records && activeUnits.map((a) => {
    const { id, name, label, upper, band, loss, critical, rating } = snapshot(a, records.get(a.id) ?? [], today);
    return { id, name, label, upper, band, loss, critical, rating, place: place(a.locationId) || "No location" };
  });
  const urgentUnits = healthRows?.filter((a) => a.critical || a.band === "Review").length ?? 0;
  const ready = equipment.filter(a => a.manufacturer?.trim() && a.model?.trim()).length;
  const groups = new Map<string, typeof rows>();
  if (flat) for (const a of rows) {
    const key = groupOf(a);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(a);
  }

  const renaming = sp.rename === "1";
  const filters = { type, at, kind, show, sort: sort === "type" ? "" : sort };
  const params = { q, view, ...filters, rename: renaming ? "1" : "" };
  const href = (changes: Partial<typeof params>) => {
    const query = new URLSearchParams(Object.entries({ ...params, ...changes }).filter(([, value]) => !!value));
    return query.size ? "/assets?" + query : "/assets";
  };
  const filtered = !!(q || type || at || kind || show);
  const tree = flat ? [] : groupEquipment(rows, loc, buildingFirst);
  const reveal = !!(q || renaming || at || type || kind || show === "retired");
  const memory = (branch: string[]) => reveal ? undefined :
    "equipment:" + JSON.stringify([org.id, user.id, view, ...branch]);
  const reset = view ? "/assets?view=" + view : "/assets";

  function row(a: (typeof rows)[number]) {
    const current = a.locationId ? loc.get(a.locationId) : null;
    const parent = current?.parentId ? loc.get(current.parentId) : null;
    const k = captureKind(a.kind);
    const model = k ? summary(k, a.details) : [a.manufacturer, a.model].filter(Boolean).join(" ");
    const description = [!flat || (sort === "type" && groups.size > 1) ? null : a.category, model].filter(Boolean).join(" · ");
    const fullLocation = current ? [current.name, parent?.name].filter(Boolean).join(" · ") : "No location set";
    return <AssetRow key={a.id + a.name} id={a.id} name={a.name} category={a.category} nested={!flat}
      location={flat ? fullLocation : parent ? current!.name : ""} description={description} code={a.code}
      photo={a.photo || a.photos[0] || null} retired={a.status === "retired"} renaming={renaming} />;
  }

  const hiddenCount = all.filter((a) => a.status === "retired").length;
  const status = show === "retired" ? "retired" : show === "all" ? "" : "active";
  const total = status ? all.filter((a) => a.status === status).length : all.length;
  const counts = new Map<string, number>();
  for (const a of scoped) counts.set(a.category, (counts.get(a.category) ?? 0) + 1);
  const chips = types.filter(t => counts.has(t) || type === t)
    .sort((a, b) => Number(b === type) - Number(a === type) || (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
  const research = user.role === "admin" && equipment.length > 0;
  const healthTitle = records ? (research ? "Health and research" : "Equipment health") : "Equipment research";
  const toolsItem = "flex w-full min-h-12 items-center gap-3 rounded-xl px-3 py-3 text-left font-medium hover:bg-brand-soft";
  const chip = (active: boolean) => "inline-flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-sm font-medium " +
    (active ? "bg-brand text-white" : "bg-white text-slate-700 ring-1 ring-inset ring-slate-200 hover:bg-brand-soft");

  return (
    <div className="mx-auto max-w-4xl">
      <header className="mb-4 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-[1.65rem] font-bold leading-tight tracking-[-0.04em] text-slate-900 sm:text-3xl">Equipment</h1>
          <p aria-live="polite" className="mt-0.5 text-sm text-slate-500">
            {rows.length}{rows.length !== total && " of " + total} {status} {total === 1 ? "item" : "items"}
          </p>
        </div>
        <div className="no-print flex shrink-0 items-center gap-2">
          {renaming ? (
            <Link className={buttonClass} href={href({rename: ""})}>Done</Link>
          ) : (
            <>
              <EquipmentSheet title="Equipment tools"
                className="relative grid size-11 place-items-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                trigger={<>
                  <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true" fill="currentColor">
                    <circle cx="4" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="20" cy="12" r="2" />
                  </svg>
                  {urgentUnits>0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-red-600" />}
                </>}>
                {(records || research) && (
                  <EquipmentSheet title={healthTitle}
                    className={toolsItem} trigger={<>
                      <Icon name="work" className="size-5 text-brand" />
                      <span>{healthTitle}</span>
                      {urgentUnits > 0 && <span className="ml-auto text-sm text-red-700">{urgentUnits} to review</span>}
                    </>}>
                    <div className="[&_summary]:list-none [&_summary::-webkit-details-marker]:hidden [&_summary]:after:float-right [&_summary]:after:content-['+'] [&_details[open]>summary]:after:content-['−']">
                      {healthRows && <HealthOverview rows={healthRows} />}
                      {research && !records && (
                        <p className="mb-4 text-sm text-slate-700">{ready} ready to research · {equipment.length-ready} missing details</p>
                      )}
                      {research && <ResearchControls key={JSON.stringify(sp)} bulk enabled={!!process.env.ANTHROPIC_API_KEY}
                        units={equipment.map(({ id, name, manufacturer, model }) => ({ id, name, manufacturer, model }))} />}
                    </div>
                  </EquipmentSheet>
                )}
                {!!rows.length && <Link href={href({rename:"1"})} className={toolsItem}><Icon name="list" />Rename equipment</Link>}
                {!hidden.includes("map") && <Link className={toolsItem} href="/map?type=asset" data-on-map><Icon name="buildings" />View on map</Link>}
                <Link className={toolsItem} href="/assets/labels"><Icon name="more" />Print QR labels</Link>
                {inventoryScope(session) && <Link className={toolsItem} href="/inventory"><Icon name="inventory" />Inventory</Link>}
                {pilotScope(session) && <Link className={toolsItem} href="/assist"><Icon name="chat" />Assist pilot</Link>}
              </EquipmentSheet>
              <Link href={`/assets/new${at ? `?at=${at}` : ""}`} data-add-equipment aria-label="Add equipment"
                className="flex min-h-11 items-center gap-1 rounded-xl bg-brand px-3.5 text-sm font-semibold text-white hover:bg-brand-dark">
                <Icon name="plus" />Add<span className="hidden sm:inline"> equipment</span>
              </Link>
            </>
          )}
        </div>
      </header>

      <EquipmentSearch key={JSON.stringify(sp)} q={q} filters={filters} view={view}>
        <Field label="Location">
          <select name="at" defaultValue={at} className={inputClass}>
            <option value="">Everywhere</option>
            <LocationOptions locations={locs} />
          </select>
        </Field>
        <Field label="Type">
          <select name="type" defaultValue={type} className={inputClass}>
            <option value="">All types</option>
            {types.map((t) => <option key={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Sort by">
          <select name="sort" defaultValue={sort} className={inputClass}>
            {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>
        {(hiddenCount > 0 || show) && (
          <Field label="Status">
            <select name="show" defaultValue={show} className={inputClass}>
              <option value="">Active</option>
              <option value="all">Include {hiddenCount} retired</option>
              <option value="retired">Retired only</option>
            </select>
          </Field>
        )}
        {kind && <input type="hidden" name="kind" value={kind} />}
        <div data-quick-kinds className="flex flex-wrap gap-2">
          {quick.map(k => (
            <Link key={k.id} data-kind-chip={k.id} href={href({ kind: k.id === kind ? "" : k.id, type: "" })}
              className={chip(k.id === kind)} aria-current={k.id === kind ? "true" : undefined}>
              {k.plural} ({scoped.filter(a => a.kind === k.id).length})
            </Link>
          ))}
        </div>
      </EquipmentSearch>
      {(filtered || filters.sort) && (
        <div className="no-print mt-2 flex flex-wrap items-center gap-x-3 text-sm text-slate-600">
          <span className="min-w-0 break-words">
            {[!flat && type, at && place(at), quick.find(k => k.id === kind)?.plural, show === "all" && "Includes retired",
              show === "retired" && "Retired only", filters.sort && SORTS.find(s => s.key === sort)?.label].filter(Boolean).join(" · ")}
          </span>
          <Link href={reset} className="ml-auto py-2 font-semibold text-brand">Clear all</Link>
        </div>
      )}
      <div className="no-print mt-3 flex flex-wrap items-center justify-between gap-1.5">
        <div role="group" aria-label="Equipment view" className="inline-flex rounded-xl bg-slate-200/70 p-1">
          {[{ label: "Groups", value: "", active: !flat }, { label: "List", value: "list", active: flat }].map(option =>
            <Link key={option.label} href={href({view: option.active ? view : option.value})} scroll={false}
              aria-current={option.active ? "page" : undefined}
              className={"flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold " +
                (option.active ? "bg-white text-brand shadow-sm" : "text-slate-600 hover:text-brand")}>
              <Icon name={option.value ? "list" : "more"} className="size-4"/>{option.label}
            </Link>)}
        </div>
        {!flat && <GroupOrder buildingFirst={buildingFirst} byType={href({view: ""})} byBuilding={href({view: "building"})}/>}
      </div>
      {flat && (chips.length > 1 || type || kind) ? (
        <div aria-label="Equipment types" role="group" className="no-print my-3 flex gap-2 overflow-x-auto py-0.5 [scrollbar-width:none]">
          <Link className={chip(!type && !kind)} aria-current={!type && !kind ? "true" : undefined} href={href({ type:"", kind:"" })}>All</Link>
          {chips.map(t => (
            <Link key={t} href={href({ type: t === type ? "" : t, kind: "" })} prefetch={false}
              aria-current={type === t ? "true" : undefined} className={chip(type === t)}>
              {t}<span className="text-xs tabular-nums opacity-75">{counts.get(t) ?? 0}</span>
            </Link>
          ))}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="mt-4">
          <Empty title={filtered ? "No matches" : "No active equipment"}>
            {filtered ? "Try a different search or clear the filters." : hiddenCount ? "Choose Filters to see retired equipment." : "Tap Add to record your first piece of equipment."}
          </Empty>
        </div>
      ) : !flat ? (
        <div key={JSON.stringify(params)} className="mt-3 divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {tree.map(group => (
            <EquipmentBranch key={group.key} title={group.label} count={group.count} kind={group.kind}
              initial={reveal} memoryKey={memory([group.key])}>
              {group.children.map(child => (
                <EquipmentBranch key={child.key} title={child.label} count={child.items.length} kind={child.kind}
                  nested initial={reveal || group.children.length === 1} memoryKey={memory([group.key, child.key])}>
                  {child.items.map(row)}
                </EquipmentBranch>
              ))}
            </EquipmentBranch>
          ))}
        </div>
      ) : (
        <div className="mt-3 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {[...groups].map(([group, items]) => (
            <section key={group} data-group={group || undefined}>
              {group && groups.size > 1 && (
                <h2 className="flex items-center gap-2 bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-700 sm:px-5">
                  <span className="min-w-0 break-words">{group}</span>
                  <span className="text-xs font-medium text-slate-500">{items.length}</span>
                </h2>
              )}
              <div className="divide-y divide-slate-100">{items.map(row)}</div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
