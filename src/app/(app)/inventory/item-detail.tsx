"use client";

import { useBackLayer } from "@/components/workspace-back";
import Link from "next/link";
import { useState } from "react";
import { Card, buttonClass, secondaryButtonClass as secondary } from "@/components/ui";
import { Icon } from "@/components/icon";
import { cleanInventoryUnit, countLabel, purchaseLink, stockRows, stockSummary, type Item } from "@/lib/inventory";
import { CountEditor, UnitEditor, fieldsFor, saveFields, buildingName, direction, locationName, photoUrl, Thumbnail,
  uncertain, type Context } from "./inventory-shared";

const textButton = "flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand";
const heading = "text-lg font-semibold tracking-tight";

type Props = {
  item: Item; context: Context; edit: (section?: string) => void;
  back: () => void; previous?: Item; archive?: () => void;
};

export function ItemDetail({ item, context, edit, back, previous, archive }: Props) {
  const [count, setCount] = useState<{ index: number; value: number | null; unit: string; revision: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const rows = stockRows(item);
  const unit = cleanInventoryUnit(item.unit);
  useBackLayer(!!count, () => {
    if (!count || busy) return;
    const changed = count.value !== rows[count.index]?.quantity || count.unit !== unit;
    if (!changed || window.confirm("Discard this count change?")) setCount(undefined);
  });
  const draft = item.state === "pending";
  const editable = !draft && !item.restricted;
  // Show the result of this edit before committing it, including the other spots.
  const preview = count?.revision === item.revision ? count : undefined;
  const [first, ...extraStock] = rows.map((row, i) => preview?.index === i ? { ...row, quantity: preview.value } : row);
  const total = stockSummary({ ...first, extraStock, unit: preview?.unit ?? unit });
  const incomplete = first.quantity === null || extraStock.some(r => r.quantity === null);
  const stale = draft && !!item.replaces && (!previous || previous.revision !== item.revision);
  const links = item.purchaseUrls.filter(url => purchaseLink.safeParse(url).success);

  async function update() {
    if (!count || busy || !editable) return;
    if (count.revision !== item.revision || !rows[count.index]) {
      setError("This item changed. Cancel and reopen the count to see the latest amount.");
      return;
    }
    setBusy(true); setError("");
    const fields = fieldsFor(item);
    fields.rows[count.index] = { ...fields.rows[count.index], quantity: count.value };
    fields.unit = count.unit;
    try {
      const result = await saveFields(fields, context);
      if (result.ok) {
        setCount(undefined);
        setNotice("Count updated.");
      } else setError(result.error);
    } catch { setError(uncertain); }
    finally { setBusy(false); }
  }

  return <div className="inv-page inv-detail">
    <div className="flex items-center justify-between gap-2">
      <button className={textButton} onClick={back}><Icon name="down" className="size-4 rotate-90"/>Inventory</button>
      {editable && <button className={secondary} onClick={() => edit()}>Edit item</button>}
      {draft && !stale && !item.restricted && <button className={buttonClass} onClick={() => edit()}>Finish draft</button>}
    </div>
    <div className="inv-head inv-item">
      {item.hasPhoto ? <a href={photoUrl(item)} aria-label="View full photo" target="_blank" rel="noreferrer"><Thumbnail item={item} large/></a>
      : editable ? <button className="flex size-24 shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-emerald-800/30 bg-brand-soft text-xs font-semibold text-brand"
        onClick={() => edit()}><Icon name="camera" className="size-6"/>Add photo</button> : <Thumbnail item={item} large/>}
      <div className="min-w-0">
        <p className="inv-category">{item.category}</p>
        <h1 className="wrap-anywhere">{item.name}</h1>
      </div>
    </div>
    {item.restricted && <p className="rounded-xl bg-amber-50 p-3 text-sm">Only locations available to you are shown. Editing requires access to all linked locations.</p>}
    {draft && <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <p className="font-semibold">Draft</p>
      <p>{stale ? "The original item changed. Use its latest details to update stock." :
        item.replaces ? "Finish this draft to update the current item." : "Finish this draft to include it in inventory."}</p>
      {previous && <Link href={"/inventory?item="+previous.id} className={textButton}>Open current item</Link>}
      {archive && <button className="min-h-11 text-sm font-semibold text-red-800" onClick={archive}>Archive draft</button>}
    </div>}
    <Card className="inv-stock overflow-hidden">
      <div className="inv-total">
        <h2 className="font-semibold text-brand-dark">{draft ? "Draft count" : preview ? "New total" : "On hand"}</h2>
        <strong aria-live="polite" className="text-xl tracking-tight text-brand-dark tabular-nums wrap-anywhere">{total}</strong>
      </div>
      {incomplete && rows.length > 1 && <p className="px-4 pt-3 text-sm text-slate-600">Some spots still need a count.</p>}
      <div className="divide-y divide-slate-200 px-4">
        {rows.map((r, i) => {
          const b = context.buildings.find(b => b.id === r.buildingId);
          const place = context.places.find(p => p.id === r.storageId && p.buildingId === r.buildingId);
          const map = place && context.pinned.includes(place.id);
          const active = count?.index === i;
          return <section key={i} className="py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-slate-600 wrap-anywhere">{b?.campus} · {buildingName(context, r.buildingId)}</p>
                <h3 className="mt-1 font-semibold wrap-anywhere">{direction(context, r)}</h3>
                {map && <Link className={textButton} href={"/map?type=storage&place="+place.id}>
                  <Icon name="buildings" className="size-4"/>Show on map</Link>}
              </div>
              {editable && !active ? <button className="inv-set-count"
                aria-label={"Edit count at "+direction(context, r)} disabled={busy}
                onClick={() => { setNotice(""); setError(""); setCount({ index: i, value: r.quantity, unit, revision: item.revision }); }}>
                {r.quantity === null ? "Set count" : <>{countLabel(r.quantity, unit)}<span className="block text-xs font-normal">Edit count</span></>}
              </button> : !active && <span className="max-w-[42%] text-right font-semibold wrap-anywhere">{countLabel(r.quantity, unit)}</span>}
            </div>
            {active && <form className="inv-inline mt-3 space-y-3" onSubmit={e => { e.preventDefault(); void update(); }}>
              <fieldset className="grid min-w-0 grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-2" disabled={busy}>
                <div className="space-y-1"><p className="text-sm font-semibold">On hand</p>
                  <CountEditor value={count.value} onChange={value => setCount({ ...count, value })}/></div>
                <UnitEditor value={count.unit} readOnly={rows.length > 1 && !!unit}
                  onChange={unit => { setError(""); setCount({ ...count, unit }); }}/>
              </fieldset>
              <p className="text-xs text-slate-600">Use 0 for empty. Leave blank if uncounted.{rows.length > 1 && (unit ?
                " Use Edit item to change how all spots are counted." : " All spots share the same unit.")}</p>
              {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
              <div className="flex gap-3">
                <button className={buttonClass} disabled={busy}>{busy ? "Saving…" : "Save count"}</button>
                <button type="button" className={textButton} disabled={busy} onClick={() => setCount(undefined)}>Cancel</button>
              </div>
            </form>}
          </section>;
        })}
        {notice && <p className="py-2 text-sm font-medium text-brand" role="status">{notice}</p>}
        {editable && <button className={textButton+" w-full"} onClick={() => edit("stock")}>Manage storage spots</button>}
      </div>
    </Card>
    <div className="inv-meta">
      <Card className="min-w-0 px-4 py-2">
        <div className="flex items-center justify-between gap-1">
          <h2 className={heading}>Where to buy</h2>
          {editable && <button className={textButton} onClick={() => edit("links")}>{links.length ? "Edit links" : "+ Add link"}</button>}
        </div>
        {links.map((url, i) => <a className="flex min-h-12 items-center justify-between gap-3 border-t border-slate-100 py-2 text-sm font-semibold text-brand"
          href={url} key={i} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          <span className="truncate">{new URL(url).hostname.replace(/^www\./, "")}</span><span className="shrink-0">View product ↗</span>
        </a>)}
        {!links.length && <p className="pb-3 text-sm text-slate-600">No purchase links yet.</p>}
      </Card>
      <Card className="min-w-0 px-4 py-2">
        <div className="flex items-center justify-between gap-1">
          <h2 className={heading}>Used in</h2>
          {editable && <button className={textButton} onClick={() => edit("use")}>{item.usedIn.length ? "Edit locations" : "+ Link locations"}</button>}
        </div>
        {item.usedIn.map(id => <Link key={id} className={textButton+" justify-between border-t border-slate-100 wrap-anywhere"}
          href={"/locations/"+id}>{locationName(context, id)}<Icon name="down" className="size-4 -rotate-90"/></Link>)}
        {!item.usedIn.length && <p className="pb-2 text-sm text-slate-600">No rooms or buildings linked yet.</p>}
      </Card>
    </div>
    {item.notes && <Card className="space-y-2 p-4"><h2 className={heading}>Notes</h2>
      <p className="text-sm whitespace-pre-wrap wrap-anywhere">{item.notes.replace(/^Reported count: /, "Previously reported count · ")}</p>
    </Card>}
  </div>;
}
