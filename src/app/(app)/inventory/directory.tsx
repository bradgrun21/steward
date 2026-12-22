"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { archiveInventoryItem } from "@/app/actions/inventory";
import { Icon } from "@/components/icon";
import { buttonClass, inputClass, secondaryButtonClass as secondary } from "@/components/ui";
import { categories, cleanInventoryUnit, stockRows, stockSummary, type Item } from "@/lib/inventory";
import { supplyMatcher } from "@/lib/walk-find";
import { buildingName, direction, locationName, Thumbnail, uncertain, type Context } from "./inventory-shared";
import { ItemDetail } from "./item-detail";
import { ItemForm } from "./item-form";

type Props = Context & { at?: string; building: string; initial: string; items: Item[] };
const action = "inline-flex min-h-11 items-center justify-center gap-1.5 text-sm font-semibold text-brand";

export default function Directory({ at, building, initial, items, ...context }: Props) {
  const { buildings, places, reviewer } = context;
  const params = useSearchParams();
  const mode = params.get("mode");
  const focus = params.get("item");
  const item = items.find(i => i.id === focus);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [site, setSite] = useState(building);
  const [storage, setStorage] = useState(initial);
  const [filter, setFilter] = useState(false);
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const selected = places.find(p => p.id === storage);
  const siteId = buildings.find(b => site === b.id)?.id;
  const location = selected?.locationId ?? (site === building && at ? at : siteId);
  const campuses = [...new Set(buildings.map(b => b.campus))];
  const matches = supplyMatcher(query);
  const placeById = new Map(places.map(p => [p.id, p]));
  const filters = [category, storage || site, status].filter(Boolean).length;
  const clear = () => { setStorage(""); setCategory(""); setSite(""); setStatus(""); setQuery(""); };

  // Keep each screen addressable and the list filters intact on Back.
  function move(target = "", id = "", section = "", notice = "", replace = false) {
    const next = new URLSearchParams();
    if (initial) next.set("storage", initial);
    if (at) next.set("at", at);
    if (target) next.set("mode", target);
    if (id) next.set("item", id);
    if (section) next.set("section", section);
    const url = "/inventory"+(next.size ? "?"+next.toString() : "");
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
    setMessage(notice);
    window.scrollTo(0, 0);
  }
  async function archive(target: Item) {
    if (busy || !reviewer) return;
    const draft = target.state === "pending";
    if (!confirm(draft ? "Archive this draft for "+target.name+"?" : "Archive "+target.name+" and all its storage counts?")) return;
    setBusy(true);
    try {
      const ok = await archiveInventoryItem(target.id);
      if (ok) move("", "", "", draft ? "Draft archived." : "Item archived.", true);
      else setMessage("This item has changed. Check the latest record before continuing.");
    } catch { setMessage(uncertain); }
    finally { setBusy(false); }
  }

  const results = items.flatMap(i => {
    if (category && i.category !== category) return [];
    const draft = i.state === "pending";
    if (draft && status) return [];
    const rows = stockRows(i).filter(row => {
      const b = buildings.find(b => b.id === row.buildingId);
      if (!b || (row.storageId && placeById.get(row.storageId)?.buildingId !== row.buildingId)) return false;
      return (!storage || storage === row.storageId) && (!site || site === b.id || site === b.campus);
    });
    if (!rows.length) return [];
    if (status === "empty" && !rows.every(r => r.quantity === 0)) return [];
    if (status === "unknown" && !rows.some(r => r.quantity === null)) return [];
    const description = (r: typeof rows[number]) => [buildingName(context,r.buildingId), direction(context,r)].filter(Boolean).join(" · ");
    const inUse = i.usedIn.map(id => locationName(context, id));
    const scope = [i.name, i.category, i.notes, ...inUse, ...i.purchaseUrls].join(" ");
    const row = query.trim() ? rows.find(r => matches([scope, description(r),
      buildings.find(b => b.id === r.buildingId)?.campus].join(" "))) : rows[0];
    if (!row) return [];
    const summary = draft ? "" : stockSummary({ ...rows[0], unit: cleanInventoryUnit(i.unit), extraStock: rows.slice(1) });
    return [{ i, draft, name: description(row), count: rows.length, summary, map: row.storageId && context.pinned.includes(row.storageId) ? row.storageId : "" }];
  });

  const notice = message && <p role="status" className="mb-3 rounded-xl bg-brand-soft px-4 py-3 text-sm font-medium text-brand-dark">{message}</p>;

  if (focus && !item) return <div className="space-y-3">
    <button className={action} onClick={() => move()}>‹ Inventory</button>
    <p>This item is unavailable. Check Inventory for the latest version.</p>
  </div>;

  if ((!item && mode === "teach") || (item && !item.restricted && mode === "edit")) return <fieldset className="min-w-0" disabled={busy}>
    {notice}
    <ItemForm key={item?.id || "new"} context={context} item={item} section={params.get("section") || ""}
      initial={{ buildingId: selected?.buildingId || siteId || "", storageId: selected?.id || null, spot: "", quantity: null }}
      saved={id => move("", id, "", "Item saved.", true)} cancel={() => move("", item?.id, "", "", true)}
      archive={item && reviewer ? () => void archive(item) : undefined}/>
  </fieldset>;
  if (item) return <fieldset className="min-w-0" disabled={busy}>
    {notice}
    <ItemDetail key={item.id} item={item} context={context} previous={items.find(i => i.id === item.replaces)}
      edit={section => move("edit", item.id, section)}
      archive={reviewer ? () => void archive(item) : undefined} back={() => move()}/>
  </fieldset>;

  return <fieldset className="mx-auto min-w-0 max-w-4xl space-y-3" disabled={busy}>
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <h1 className="text-[1.7rem] font-bold tracking-tight">Inventory</h1>
        <span className="rounded-full bg-slate-200/70 px-2.5 py-0.5 text-sm font-semibold text-slate-600">{results.filter(r => !r.draft).length}</span>
      </div>
      <button className={buttonClass} onClick={() => move("teach")}><Icon name="plus" className="size-4"/>Add item</button>
    </div>
    <div className="flex gap-2">
      <label className="relative min-w-0 flex-1">
        <Icon name="search" className="absolute top-3 left-3 size-5 text-slate-500"/>
        <input type="search" aria-label="Find supplies" placeholder="Search items or locations" className={inputClass+" !pl-10"}
          value={query} onChange={e => setQuery(e.target.value)}/>
      </label>
      <button className={secondary+" !px-3 aria-pressed:bg-brand-soft"} aria-expanded={filter} aria-pressed={filter}
        aria-label="Filters" onClick={() => setFilter(!filter)}><Icon name="settings"/>{filters > 0 ? filters : ""}</button>
    </div>
    {filter && <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2">
      <select aria-label="Campus or building" className={inputClass} value={site} onChange={e => { setSite(e.target.value); setStorage(""); }}>
        <option value="">All campuses</option>
        {campuses.map(c => <optgroup key={c} label={c}><option value={c}>All of {c}</option>
          {buildings.filter(b => b.campus === c).map(b => <option value={b.id} key={b.id}>{b.name}</option>)}</optgroup>)}
      </select>
      <select aria-label="Storage location" className={inputClass} value={storage} onChange={e => setStorage(e.target.value)}>
        <option value="">All storage locations</option>
        {places.filter(p => !site || site === p.buildingId || site === buildings.find(b => b.id === p.buildingId)?.campus)
          .map(p => <option key={p.id} value={p.id}>{buildingName(context,p.buildingId)} · {p.label}</option>)}
      </select>
      <select aria-label="Filter by category" className={inputClass} value={category} onChange={e => setCategory(e.target.value)}>
        <option value="">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}
      </select>
      <select aria-label="Count status" className={inputClass} value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">All counts</option><option value="empty">Out of stock</option><option value="unknown">Not counted</option>
      </select>
      <button className={action} onClick={clear}>Reset</button><button className={buttonClass} onClick={() => setFilter(false)}>Show {results.length} {results.length===1?"result":"results"}</button>
    </div>}
    {!filter && filters > 0 && <div className="flex items-center justify-between gap-2 rounded-xl bg-brand-soft px-3 text-sm">
      <span className="min-w-0 wrap-anywhere">{[selected?.label || (siteId ? buildingName(context,siteId) : site), category,
        status === "unknown" ? "Not counted" : status ? "Out of stock" : ""].filter(Boolean).join(" · ")}</span>
      <button className={action} onClick={clear}>Clear</button>
    </div>}
    <div className="flex flex-wrap items-center gap-x-4">
      <Link className={action} href={"/inventory/storage"+(location ? "?at="+location : "")}><Icon name="buildings" className="size-4"/>Storage</Link>
      <Link className={action} prefetch={false} href={"/inventory/walk"+(storage ? "?storage="+storage : location ? "?at="+location : "")}>
        <Icon name="camera" className="size-4"/>Supply walk</Link>
    </div>
    {notice}
    {!results.length && <div className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-600">
      <p>{filters || query ? "No matches in this view." : "Add your first inventory item or start a supply walk."}</p>
      {filters || query ? <button className={action} onClick={clear}>Clear filters</button> : null}
    </div>}
    {results.length > 0 && <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      {results.map(({i, draft, name, count, summary, map}) => (
        <article className="flex items-center" key={i.id}>
          <button className="flex min-w-0 flex-1 items-center gap-3 px-3 py-4 text-left hover:bg-slate-50 sm:px-5" onClick={() => move("", i.id)}>
            <Thumbnail item={i}/>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] leading-5 font-semibold wrap-anywhere sm:text-base">{i.name}</span>
              <span className="mt-1 block text-[13px] leading-[1.35] text-slate-600 wrap-anywhere">{name}{count>1 && " +"+(count-1)+" more"}</span>
              {draft ? <span className="mt-1.5 inline-block rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">Draft</span> :
                <span className={"mt-1.5 block text-sm font-semibold tabular-nums "+(summary === "Not counted" ? "text-slate-500" :
                  /^0( |$)/.test(summary) ? "text-amber-800" : "text-brand")}>{summary}</span>}
            </span>
            <Icon name="down" className="size-4 -rotate-90 text-slate-400"/>
          </button>
          {map && !draft && <Link className="mr-2 inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-brand"
            href={"/map?type=storage&place="+map}>Map</Link>}
        </article>
      ))}
    </div>}
  </fieldset>;
}
