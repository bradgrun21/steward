"use client";

import Link from "next/link";
import { useState } from "react";
import { Card, buttonClass, inputClass, secondaryButtonClass as secondary } from "@/components/ui";
import { Icon } from "@/components/icon";
import { countLabel, purchaseLink, stockRows, stockSummary, type Item } from "@/lib/inventory";
import { CountEditor, fieldsFor, saveFields, buildingName, direction, locationName, photoUrl, Thumbnail,
  uncertain, type Context } from "./inventory-shared";

const textButton = "flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand";
const heading = "text-lg font-semibold tracking-tight";

type Props = {
  item: Item; context: Context; edit: (section?: string) => void;
  back: () => void; previous?: Item; decide: (decision: string) => void;
  saved: (id: string, pending: boolean) => void;
};

export function ItemDetail({ item, context, edit, back, previous, decide, saved }: Props) {
  const [count, setCount] = useState<{ index: number; value: number | null; unit: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const rows = stockRows(item);
  const reviewing = item.state === "pending";
  const editable = !reviewing && !item.restricted;
  const { reviewer } = context;
  const incomplete = rows.some(r => r.quantity === null);
  const stale = !!item.replaces && (!previous || previous.revision !== item.revision);
  const links = item.purchaseUrls.filter(url => purchaseLink.safeParse(url).success);

  async function update() {
    if (!count || busy) return;
    setBusy(true); setError("");
    const fields = fieldsFor(item);
    fields.rows[count.index].quantity = count.value;
    fields.unit = count.unit;
    try {
      const result = await saveFields(fields, context);
      if (result.ok) {
        setCount(undefined);
        if (result.pending) saved(result.id, true);
        else setNotice("Count updated.");
      } else setError(result.error);
    } catch { setError(uncertain); }
    finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-3xl space-y-4">
    <div className="flex items-center justify-between gap-2">
      <button className={textButton} onClick={back}><Icon name="down" className="size-4 rotate-90"/>{reviewing ? "Review" : "Inventory"}</button>
      {editable && <button className={secondary} onClick={() => edit()}>{reviewer ? "Edit item" : "Suggest change"}</button>}
    </div>
    <div className="flex items-center gap-4 pb-1">
      {item.hasPhoto ? <a href={photoUrl(item)} aria-label="View full photo" target="_blank" rel="noreferrer"><Thumbnail item={item} large/></a>
      : editable ? <button className="flex size-24 shrink-0 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-emerald-800/30 bg-brand-soft text-xs font-semibold text-brand"
        onClick={() => edit()}><Icon name="camera" className="size-6"/>Add photo</button> : <Thumbnail item={item} large/>}
      <div className="min-w-0">
        <p className="mb-1 text-sm text-slate-600">{item.category}</p>
        <h1 className="text-xl font-bold tracking-tight wrap-anywhere sm:text-2xl">{item.name}</h1>
      </div>
    </div>
    {item.restricted && <p className="rounded-xl bg-amber-50 p-3 text-sm">Only locations available to you are shown. Editing requires access to all linked locations.</p>}
    {reviewing && <Card className="space-y-2 p-4">
      <h2 className="font-semibold">{item.replaces ? "Proposed changes" : "New item for review"}</h2>
      {stale ? <p className="text-sm">The original changed. Reject this suggestion and check the latest item.</p> :
        previous && <Link href={"/inventory?item="+previous.id} className={textButton} target="_blank">Compare with current item ↗</Link>}
      {reviewer && <div className="flex gap-2">
        <button className={buttonClass} disabled={stale || item.restricted} onClick={() => decide("approved")}>Approve</button>
        <button className={secondary} onClick={() => decide("rejected")}>Reject</button>
      </div>}
    </Card>}
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-brand-soft px-4 py-3">
        <h2 className="font-semibold text-brand-dark">On hand</h2>
        <strong className="text-xl tracking-tight text-brand-dark tabular-nums">{stockSummary(item)}</strong>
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
                <p className="text-sm text-slate-600">{b?.campus} · {buildingName(context, r.buildingId)}</p>
                <h3 className="mt-1 font-semibold wrap-anywhere">{direction(context, r)}</h3>
                {map && <Link className={textButton} href={"/map?type=storage&place="+place.id}>
                  <Icon name="buildings" className="size-4"/>Show on map</Link>}
              </div>
              {editable && !active ? <button className="min-h-12 max-w-[42%] rounded-xl border border-slate-200 px-3 py-1 text-right text-sm font-semibold text-brand wrap-anywhere"
                aria-label={"Edit count at "+direction(context, r)} disabled={busy}
                onClick={() => { setNotice(""); setError(""); setCount({ index: i, value: r.quantity, unit: item.unit }); }}>
                {r.quantity === null ? "Set count" : <>{countLabel(r.quantity, item.unit)}<span className="block text-xs font-normal">Edit count</span></>}
              </button> : !active && <span className="max-w-[42%] text-right font-semibold wrap-anywhere">{countLabel(r.quantity, item.unit)}</span>}
            </div>
            {active && <form className="mt-3 space-y-3" onSubmit={e => { e.preventDefault(); void update(); }}>
              <fieldset className="grid min-w-0 grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-2" disabled={busy}>
                <div className="space-y-1"><p className="text-sm font-semibold">On hand</p>
                  <CountEditor value={count.value} onChange={value => setCount({ ...count, value })}/></div>
                <label className="block space-y-1 text-sm font-semibold">Unit
                  <input className={inputClass} maxLength={24} placeholder="boxes" value={count.unit}
                    readOnly={rows.length > 1 && !!item.unit} onChange={e => setCount({ ...count, unit: e.target.value })}/></label>
              </fieldset>
              <p className="text-xs text-slate-600">Use 0 for empty. Leave blank if uncounted.{rows.length > 1 && " All spots share the same unit."}</p>
              {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
              <div className="flex gap-3">
                <button className={buttonClass} disabled={busy}>{busy ? "Saving…" : reviewer ? "Save count" : "Submit for review"}</button>
                <button type="button" className={textButton} disabled={busy} onClick={() => setCount(undefined)}>Cancel</button>
              </div>
            </form>}
          </section>;
        })}
        {notice && <p className="py-2 text-sm font-medium text-brand" role="status">{notice}</p>}
        {editable && <button className={textButton+" w-full"} onClick={() => edit("stock")}>Manage storage spots</button>}
      </div>
    </Card>
    <Card className="px-4 py-2">
      <div className="flex items-center justify-between gap-1">
        <h2 className={heading}>Where to buy</h2>
        {editable && <button className={textButton} onClick={() => edit("links")}>{links.length ? "Edit links" : "+ Add link"}</button>}
      </div>
      {links.map((url, i) => <a className="flex min-h-12 items-center justify-between gap-3 border-t border-slate-100 py-2 text-sm font-semibold text-brand"
        href={url} key={i} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        <span className="truncate">{new URL(url).hostname.replace(/^www\./, "")}</span><span className="shrink-0">View product ↗</span>
      </a>)}
      {!links.length && !editable && <p className="pb-3 text-sm text-slate-600">No purchase links.</p>}
    </Card>
    <Card className="px-4 py-2">
      <div className="flex items-center justify-between gap-1">
        <h2 className={heading}>Used in</h2>
        {editable && <button className={textButton} onClick={() => edit("use")}>{item.usedIn.length ? "Edit locations" : "+ Link locations"}</button>}
      </div>
      {item.usedIn.map(id => <Link key={id} className={textButton+" justify-between border-t border-slate-100"}
        href={"/locations/"+id}>{locationName(context, id)}<Icon name="down" className="size-4 -rotate-90"/></Link>)}
      {!item.usedIn.length && <p className="pb-2 text-sm text-slate-600">No rooms or buildings linked yet.</p>}
    </Card>
    {item.notes && <Card className="space-y-2 p-4"><h2 className={heading}>Notes</h2>
      <p className="text-sm whitespace-pre-wrap wrap-anywhere">{item.notes.replace(/^Reported count: /, "Previously reported count · ")}</p>
    </Card>}
  </div>;
}
