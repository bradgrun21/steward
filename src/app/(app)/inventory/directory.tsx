"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { decideItem } from "@/app/actions/inventory";
import { Icon } from "@/components/icon";
import { buttonClass, inputClass, secondaryButtonClass as secondary } from "@/components/ui";
import { categories, stockRows, stockSummary, type Item } from "@/lib/inventory";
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
  const reviewing = mode === "review";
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
  const pending = items.filter(i => i.state === "pending");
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
  async function decide(target: Item, decision: string, list = false) {
    if (busy || (decision === "archived" && !confirm("Archive "+target.name+" and all its storage counts?"))) return;
    setBusy(true);
    try {
      const ok = await decideItem(target.id, decision);
      if (!ok) setMessage("This item has changed. Check the latest record before continuing.");
      else if (decision === "archived") move("", "", "", "Item archived.", true);
      else if (list) setMessage("Item "+decision+".");
      else move("review", "", "", "Item "+decision+".", true);
    } catch { setMessage(uncertain); }
    finally { setBusy(false); }
  }
  function saved(id: string, pending: boolean) {
    move(pending ? "review" : "", pending ? "" : id, "", pending ? "Submitted for review." : "Item saved.", true);
  }

  const results = (reviewing ? pending : items.filter(i => i.state === "approved")).flatMap(i => {
    if (!reviewing && category && i.category !== category) return [];
    const rows = stockRows(i).filter(row => {
      const b = buildings.find(b => b.id === row.buildingId);
      if (!b || (row.storageId && placeById.get(row.storageId)?.buildingId !== row.buildingId)) return false;
      return reviewing || ((!storage || storage === row.storageId) && (!site || site === b.id || site === b.campus));
    });
    if (!rows.length) return [];
    if (!reviewing && status === "empty" && !rows.every(r => r.quantity === 0)) return [];
    if (!reviewing && status === "unknown" && !rows.some(r => r.quantity === null)) return [];
    const description = (r: typeof rows[number]) => [buildingName(context,r.buildingId), direction(context,r)].filter(Boolean).join(" · ");
    const inUse = i.usedIn.map(id => locationName(context, id));
    const scope = [i.name, i.category, i.notes, ...inUse, ...i.purchaseUrls].join(" ");
    const row = !reviewing && query.trim() ? rows.find(r => matches([scope, description(r),
      buildings.find(b => b.id === r.buildingId)?.campus].join(" "))) : rows[0];
    if (!row) return [];
    const summary = stockSummary({ ...rows[0], unit: i.unit, extraStock: rows.slice(1) });
    return [{ i, name: description(row), count: rows.length, summary, map: row.storageId && context.pinned.includes(row.storageId) ? row.storageId : "" }];
  });

  const notice = message && <p role="status" className="mb-3 rounded-xl bg-brand-soft px-4 py-3 text-sm font-medium text-brand-dark">{message}</p>;

  if (focus && !item) return <div className="space-y-3">
    <button className={action} onClick={() => move()}>‹ Inventory</button>
    <p>This item is unavailable. Check Inventory for the latest approved version.</p>
  </div>;

  if (mode === "teach" || (item && item.state === "approved" && !item.restricted && mode === "edit")) return <>
    {notice}
    <ItemForm key={item?.id || "new"} context={context} item={item} section={params.get("section") || ""}
      initial={{ buildingId: selected?.buildingId || siteId || "", storageId: selected?.id || null, spot: "", quantity: null }}
      saved={saved} cancel={() => move("", item?.id, "", "", true)}
      archive={item && reviewer ? () => void decide(item, "archived") : undefined}/>
  </>;
  if (item) return <fieldset className="min-w-0" disabled={busy}>
    {notice}
    <ItemDetail key={item.id} item={item} context={context} previous={items.find(i => i.id === item.replaces)}
      saved={saved} edit={section => move("edit", item.id, section)}
      decide={state => void decide(item, state)} back={() => move(item.state === "pending" ? "review" : "")}/>
  </fieldset>;

  return <fieldset className="mx-auto min-w-0 max-w-4xl space-y-3" disabled={busy}>
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <h1 className="text-[1.7rem] font-bold tracking-tight">{reviewing ? "Review" : "Inventory"}</h1>
        <span className="rounded-full bg-slate-200/70 px-2.5 py-0.5 text-sm font-semibold text-slate-600">{results.length}</span>
      </div>
      {reviewing ? <button className={secondary} onClick={() => move()}>Inventory</button> :
        <button className={buttonClass} onClick={() => move("teach")}><Icon name="plus" className="size-4"/>Add item</button>}
    </div>
    {reviewing ? <p className="text-sm text-slate-600">Open a suggestion to check its photo, counts and locations.</p> : <>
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
        <button className={action} onClick={clear}>Reset</button><button className={buttonClass} onClick={() => setFilter(false)}>Show {results.length} items</button>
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
        {pending.length > 0 && <button className={action+" ml-auto"} onClick={() => move("review")}>Review ({pending.length})</button>}
      </div>
    </>}
    {notice}
    {!results.length && <div className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-600">
      <p>{reviewing ? "No suggestions awaiting review." : filters || query ? "No matches in this view." : "Add your first inventory item or start a supply walk."}</p>
      {!reviewing && (filters || query) ? <button className={action} onClick={clear}>Clear filters</button> : null}
    </div>}
    {results.length > 0 && <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      {results.map(({i, name, count, summary, map}) => {
        const stale = i.replaces && !items.some(o => o.id === i.replaces && o.revision === i.revision);
        return <article className="relative" key={i.id}>
          <button className="flex w-full items-center gap-3 px-3 py-4 text-left hover:bg-slate-50 sm:px-5" onClick={() => move(reviewing ? "review" : "", i.id)}>
            <Thumbnail item={i}/>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] leading-5 font-semibold wrap-anywhere sm:text-base">{i.name}</span>
              <span className="mt-1 block text-[13px] leading-[1.35] text-slate-600 wrap-anywhere">{name}{count>1 && " +"+(count-1)+" more"}</span>
              <span className={"mt-1.5 block text-sm font-semibold tabular-nums "+(summary === "Not counted" ? "text-slate-500" :
                /^0( |$)/.test(summary) ? "text-amber-800" : "text-brand")}>{summary}</span>
            </span>
            <Icon name="down" className="size-4 -rotate-90 text-slate-400"/>
          </button>
          {map && !reviewing && <Link className="absolute right-9 bottom-2 min-h-9 rounded-lg bg-white px-2 py-2 text-xs font-semibold text-brand"
            href={"/map?type=storage&place="+map}>Map</Link>}
          {reviewing && <div className="space-y-2 px-4 pb-3 text-sm text-slate-600">
            <p>{i.category}{i.replaces && " · Suggested change"}{stale && " · Original changed"}</p>
            {reviewer && <div className="flex gap-2">
              {!i.replaces && !i.restricted && <button className={buttonClass} onClick={() => void decide(i, "approved", true)}>Approve</button>}
              <button className={secondary} onClick={() => void decide(i, "rejected", true)}>Reject</button>
            </div>}
          </div>}
        </article>;
      })}
    </div>}
  </fieldset>;
}
