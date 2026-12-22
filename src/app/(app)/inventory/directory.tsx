"use client";

import { useBackLayer } from "@/components/workspace-back";
import Link from "next/link";
import "./inventory.css";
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

type Booking={id:string;item:string;plan:string;title:string;when:string;equipment:string;attention:boolean;status:string};
function Bookings({rows}:{rows?:Booking[]}){
  if(!rows?.length)return null;
  const issues=rows.filter(r=>r.attention).length;
  return <details className="my-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
    <summary className="cursor-pointer font-semibold">Event reservations · {rows.length} {issues>0&&<span className="text-amber-900"> · {issues} to review</span>}</summary>
    <div className="max-h-96 overflow-auto">{rows.map(r=><Link key={r.id} href={"/events/"+r.plan+"?equipment=1#equipment"} className="block space-y-1 border-b py-3 wrap-anywhere">
      <b className="st-link">{r.title} · {r.when}</b><p>{r.equipment}</p>
      <p className={r.attention?"text-amber-900 font-semibold":"text-emerald-800"}>{r.status}</p>
    </Link>)}</div>
  </details>;
}
type Props = Context & { bookings?:Booking[]; at?: string; building: string; initial: string; items: Item[] };
const action = "inline-flex min-h-11 items-center justify-center gap-1.5 text-sm font-semibold text-brand";

export default function Directory({ at, building, initial, items, bookings, ...context }: Props) {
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
  useBackLayer(filter && !focus && !mode, () => setFilter(false));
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
    <Bookings rows={bookings?.filter(b=>b.item===item.id)}/>
    <ItemDetail key={item.id} item={item} context={context} previous={items.find(i => i.id === item.replaces)}
      edit={section => move("edit", item.id, section)}
      archive={reviewer ? () => void archive(item) : undefined} back={() => move("", "", "", "", true)}/>
  </fieldset>;

  const drafts = results.filter(r => r.draft).length;
  const saved = results.length - drafts;
  return <fieldset className="inv-page inv-list" disabled={busy}>
    <div className="inv-head">
      <h1>Inventory</h1>
      <div className="inv-actions">
        <button className={secondary} onClick={() => move("teach")}><Icon name="plus" className="size-4"/>Add item</button>
        <Link className={buttonClass} prefetch={false} href={"/inventory/walk"+(storage ? "?storage="+storage : location ? "?at="+location : "")}>
          <Icon name="camera" className="size-5"/>{storage ? "Scan here" : "Scan supplies"}
        </Link>
      </div>
      <div className="inv-search">
        <label>
          <Icon name="search"/>
          <input type="search" aria-label="Find supplies" placeholder="Find items or locations"
            value={query} onChange={e => setQuery(e.target.value)}/>
        </label>
        <button className={secondary} aria-expanded={filter} aria-pressed={filter}
          aria-label="Filters" onClick={() => setFilter(!filter)}>
          <Icon name="settings"/><span>Filters</span>{filters > 0 && <strong>{filters}</strong>}
        </button>
      </div>
    </div>
    <Bookings rows={bookings}/>
    {filter && <div className="st-panel grid gap-3 p-4 sm:grid-cols-2">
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
    {notice}
    <section className="st-panel" aria-label="Inventory results">
      <div className="inv-results">
        <h2 aria-live="polite" aria-atomic="true">
          {saved} {saved === 1 ? "item" : "items"}
          {drafts > 0 && <span> · {drafts} {drafts === 1 ? "draft" : "drafts"}</span>}
        </h2>
        <Link className={action} href={"/inventory/storage"+(location ? "?at="+location : "")}>
          <Icon name="buildings" className="size-4"/>Storage locations
        </Link>
      </div>
      {!results.length && <div className="inv-empty">
        <Icon name="inventory" className="mx-auto mb-3 size-8 text-brand"/>
        <p>{filters || query ? "No items match your search." : "Add an item or scan your first shelf."}</p>
        {filters || query ? <button className={action} onClick={clear}>Clear search and filters</button> : null}
      </div>}
      {results.map(({i, draft, name, count, summary, map}) => (
        <article className="inv-row" key={i.id}>
          <button onClick={() => move("", i.id)}>
            <Thumbnail item={i}/>
            <span className="inv-desc">
              <strong>{i.name}</strong>
              <span>{name}{count > 1 && <span> · +{count - 1} more</span>}</span>
            </span>
            <span className="inv-qty" data-state={draft ? "draft" : summary === "Not counted" ? "unknown" :
              /^0( |$)/.test(summary) ? "empty" : undefined}>{draft ? "Draft" : summary}</span>
            <Icon name="down" className="size-4 -rotate-90 text-slate-400"/>
          </button>
          {map && !draft && <Link aria-label={"Map for "+i.name} className="inv-map"
            href={"/map?type=storage&place="+map}>Map</Link>}
        </article>
      ))}
    </section>
  </fieldset>;
}
