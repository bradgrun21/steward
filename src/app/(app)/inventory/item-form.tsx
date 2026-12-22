"use client";

import { useBackLayer } from "@/components/workspace-back";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icon";
import { Card, buttonClass, inputClass, secondaryButtonClass as secondary } from "@/components/ui";
import { useWalkCamera } from "@/components/use-walk-camera";
import { categories, cleanInventoryUnit, purchaseLink, type Item, type Stock } from "@/lib/inventory";
import { CountEditor, UnitEditor, fieldsFor, locationName, photoUrl, saveFields, uncertain, type Context, type FormFields } from "./inventory-shared";

const label = "block space-y-1 text-sm font-semibold";
const heading = "font-semibold tracking-tight";
const textButton = "min-h-11 text-sm font-semibold text-brand";
const newSpot: Stock = { buildingId: "", storageId: null, spot: "", quantity: null };

type Props = {
  context: Context; item?: Item; initial: Stock; section?: string; cancel: () => void;
  saved: (id: string) => void; archive?: () => void;
};

export function ItemForm({ context, item, initial, section, cancel, saved, archive }: Props) {
  const { buildings, places, teach } = context;
  const isDraft = item?.state === "pending";
  const [form, setForm] = useState<FormFields>(() => item ? fieldsFor(item) : {
    name: "", category: "", notes: "", rows: [initial], unit: "", purchaseUrls: [], usedIn: [], replaces: null, revision: 0,
  });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [photo, setPhoto] = useState<File>();
  const [remove, setRemove] = useState(false);
  const [keep, setKeep] = useState(true);
  const [searchRoom, setSearchRoom] = useState("");
  const [picker, setPicker] = useState(section === "use");
  const [description, setDescription] = useState("");
  const [identify, setIdentify] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  const { prepare } = useWalkCamera();
  const [original] = useState(form);
  useBackLayer(true, () => {
    if (busy) return;
    if (identify) { setIdentify(false); return; }
    if (picker) { setPicker(false); return; }
    const dirty = !!photo || remove || JSON.stringify(form) !== JSON.stringify(original);
    if (!dirty || window.confirm("Discard unsaved item changes?")) cancel();
  });

  useEffect(() => {
    if (section) document.getElementById("inv-"+section)?.scrollIntoView({block:"start"});
  }, [section]);
  useEffect(() => {
    if (!photo) return;
    const url = URL.createObjectURL(photo);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function patch(fields: Partial<FormFields>) {
    setForm(old => ({ ...old, ...fields }));
    setError("");
  }

  function updateSpot(index: number, fields: Partial<Stock>) {
    patch({ rows: form.rows.map((r, i) => i === index ? { ...r, ...fields } : r) });
  }

  async function attach(file: File) {
    setBusy("Preparing photo…");
    setMessage("");
    try {
      setPhoto(await prepare(file));
      setRemove(false);
      setKeep(true);
    } catch { setMessage("Couldn’t prepare this photo. Choose another image."); }
    finally { setBusy(""); }
  }

  async function draft() {
    const data = new FormData();
    if (photo) data.set("photo", photo);
    data.set("description", description);
    setBusy("Identifying…");
    setMessage("");
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 18000);
    try {
      const res = await fetch("/api/inventory/draft", {
        method: "POST", body: data, signal: controller.signal, headers: { "X-Steward-Draft": "1" },
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || !result?.draft) {
        setMessage(result?.error || "Couldn’t identify this item. You can still enter it below.");
        return;
      }
      const d = result.draft;
      setForm(f => ({
        ...f, name: f.name || d.name, category: f.category || d.category || "",
        unit: f.unit || cleanInventoryUnit(d.unit), notes: f.notes || d.notes || "",
        rows: f.rows.map((r, i) => i ? r : { ...r, spot: r.spot || d.spot || "", quantity: r.quantity ?? d.quantity ?? null }),
      }));
      setIdentify(false);
      setMessage("Details filled in. Check the count and storage spot.");
    } catch { setMessage("Identification interrupted. Your photo and details are still here."); }
    finally { clearTimeout(timer); setBusy(""); }
  }

  async function submit() {
    if (busy) return;
    const urls = form.purchaseUrls.map(url => url.trim()).filter(Boolean);
    if (urls.some(url => !purchaseLink.safeParse(url).success)) {
      setError("Use a complete product link starting with https://");
      document.getElementById("inv-links")?.scrollIntoView();
      return;
    }
    setBusy("Saving…"); setError("");
    try {
      const result = await saveFields(form, context, keep ? photo : undefined, remove);
      if (!result.ok) setError(result.error);
      else saved(result.id);
    } catch { setError(uncertain); }
    finally { setBusy(""); }
  }

  const rooms = context.locations.map(l => ({ id: l.id, label: locationName(context, l.id) }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
    .filter(l => l.label.toLowerCase().includes(searchRoom.toLowerCase().trim()));
  const urls = form.purchaseUrls.length ? form.purchaseUrls : [""];
  const oldPhoto = item?.hasPhoto && !remove;
  const single = form.rows.length === 1;
  const unit = cleanInventoryUnit(form.unit);
  const saveLabel = !item || (isDraft && !item.replaces) ? "Save item" : "Save changes";
  const category = <label className={label}>Category
    <select className={inputClass} required value={form.category} onChange={e => patch({ category: e.target.value })}>
      <option value="">Select…</option>{categories.map(c => <option key={c}>{c}</option>)}
    </select>
  </label>;

  return <form onSubmit={e => { e.preventDefault(); void submit(); }} className="inv-page inv-editor">
    <fieldset disabled={!!busy} className="min-w-0 space-y-4">
      <div className="inv-edit-head">
        <h1 className="text-2xl font-bold tracking-tight">{isDraft ? "Finish draft" : item ? "Edit item" : "Add item"}</h1>
        <button type="button" className={textButton} onClick={cancel}>Cancel</button>
      </div>
      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          {photo ?
            // eslint-disable-next-line @next/next/no-img-element
            <img ref={image} className="size-16 rounded-lg object-cover" alt="New item photo"/> :
            oldPhoto ?
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photoUrl(item)} className="size-16 rounded-lg object-cover" alt="Current item photo"/> : null}
          <label className={secondary+" cursor-pointer focus-within:ring-2"}>
            <Icon name="camera"/>{oldPhoto || photo ? "Change photo" : "Add photo"}
            <input className="sr-only" type="file" accept="image/*" aria-label="Item photo"
              onChange={e => { const file = e.target.files?.[0]; if (file) void attach(file); e.target.value = ""; }}/>
          </label>
          {(photo || oldPhoto) && <button type="button" className={textButton} onClick={() => {
            if (!photo) setRemove(true);
            setPhoto(undefined); setMessage("");
          }}>Remove photo</button>}
          {teach && !item && <button type="button" className={textButton+" inline-flex items-center gap-2"} onClick={() => setIdentify(!identify)}
            aria-expanded={identify}><Icon name="search" className="size-4"/>{identify ? "Hide scanner" : "Identify with AI"}</button>}
        </div>
        {photo && <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={keep} onChange={e => setKeep(e.target.checked)}/>
          Save this photo with the item
        </label>}
        {identify && <div className="space-y-2 rounded-xl bg-slate-50 p-3">
          <textarea className={inputClass} value={description} maxLength={800} aria-label="Description"
            placeholder="Type or dictate what you see, how many and where." onChange={e => setDescription(e.target.value)}/>
          <p className="text-xs text-slate-600">Filling in details sends the selected photo and description to Anthropic. Keep people and personal information out of view.</p>
          <button className={secondary} type="button" disabled={!photo && !description.trim()} onClick={() => void draft()}>Fill in details</button>
        </div>}
        {message && <p className="text-sm" role="status">{message}</p>}
        <label className={label}>Item name<input className={inputClass} required maxLength={120} value={form.name}
          onChange={e => patch({ name: e.target.value })} placeholder="e.g. Tall kitchen bags, 13 gal"/></label>
        <div className="grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-2">
          {single ? <div className={label}>
            <p>On hand</p>
            <CountEditor value={form.rows[0].quantity} onChange={quantity => updateSpot(0, { quantity })}/>
          </div> : category}
          <UnitEditor value={form.unit} onChange={unit => patch({ unit })}/>
          {single && <p className="col-span-2 text-xs text-slate-600">Use 0 for empty. Leave blank if uncounted.</p>}
        </div>
        {single && category}
      </Card>
      <Card className="space-y-4 p-4" >
        <h2 className={heading} id="inv-stock">{single ? "Storage" : "Storage & counts"}</h2>
        {form.rows.map((r, i) => <div key={i} className={"space-y-3 "+(i ? "border-t pt-4" : "")}>
          {form.rows.length > 1 && <div className="flex items-center justify-between text-sm">
            <strong>Spot {i+1}</strong><button type="button" className={textButton}
              onClick={() => patch({ rows: form.rows.filter((_, n) => i !== n) })}>Remove spot</button>
          </div>}
          <label className={label}>Building<select className={inputClass} value={r.buildingId} required
            onChange={e => updateSpot(i, { buildingId: e.target.value, storageId: null, spot: r.buildingId ? "" : r.spot })}>
            <option value="">Choose building</option>{buildings.map(b => <option key={b.id} value={b.id}>{b.campus} · {b.name}</option>)}
          </select></label>
          <label className={label}>Storage location<select className={inputClass} value={r.storageId || ""}
            onChange={e => updateSpot(i, { storageId: e.target.value || null, spot: "" })}>
            <option value="">Describe manually</option>
            {places.filter(p => p.buildingId === r.buildingId).map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select></label>
          <label className={label}>{r.storageId ? "Shelf or bin (optional)" : "Storage spot"}
            <input className={inputClass} required={!r.storageId} placeholder="Room, shelf or bin" value={r.spot} maxLength={180}
              onChange={e => updateSpot(i, { spot: e.target.value })}/></label>
          {!single && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-semibold wrap-anywhere">On hand {unit && "("+unit+")"}</span>
            <div className="w-48"><CountEditor value={r.quantity} onChange={quantity => updateSpot(i, { quantity })}/></div>
          </div>}
        </div>)}
        <div className="flex flex-wrap items-center justify-between gap-1">
          <button type="button" className={textButton} disabled={form.rows.length >= 50}
            onClick={() => patch({ rows: [...form.rows, { ...newSpot, buildingId: form.rows.at(-1)?.buildingId || "" }] })}>+ Add storage spot</button>
          {!single && <span className="text-xs text-slate-500">Leave blank if uncounted.</span>}
        </div>
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className={heading} id="inv-links">Where to buy</h2>
        {urls.map((url, i) => <div key={i} className="flex items-center gap-2">
          <input className={inputClass} type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" autoComplete="off"
            aria-label={"Purchase link "+(i+1)} placeholder="https://…" value={url} maxLength={2048}
            onChange={e => patch({ purchaseUrls: urls.map((v, n) => n === i ? e.target.value : v) })}/>
          {(url || urls.length>1) && <button type="button" className="grid size-10 shrink-0 place-items-center text-slate-500"
            aria-label={"Remove link "+(i+1)} onClick={() => patch({ purchaseUrls: urls.filter((_, n) => n !== i) })}><Icon name="close"/></button>}
        </div>)}
        {urls.length < 8 && urls.at(-1)?.trim() && <button className={textButton} type="button"
          onClick={() => patch({ purchaseUrls: [...urls, ""] })}>+ Add another link</button>}
      </Card>
      <Card className="space-y-2 p-4">
        <div className="flex items-center justify-between gap-2" id="inv-use">
          <h2 className={heading}>Used in ({form.usedIn.length})</h2>
          <button type="button" className={textButton} aria-expanded={picker} onClick={() => setPicker(!picker)}>{picker ? "Done" : "Link locations"}</button>
        </div>
        <p className="text-sm text-slate-600">Link rooms or buildings that use this item. Stock stays at its storage spot.</p>
        {picker ? <>
          <input type="search" placeholder="Find a room or building" className={inputClass} aria-label="Find a room or building"
            value={searchRoom} onChange={e => setSearchRoom(e.target.value)}/>
          <div className="max-h-60 overflow-auto overscroll-contain">
            {!rooms.length && <p className="py-3 text-sm">No matching locations.</p>}
            {rooms.map(r => <label className="flex min-h-11 items-center gap-3 border-b py-1 text-sm" key={r.id}>
              <input type="checkbox" className="size-5 shrink-0" checked={form.usedIn.includes(r.id)}
                onChange={e => patch({ usedIn: e.target.checked ? [...form.usedIn, r.id] : form.usedIn.filter(id => id !== r.id) })}/>
              {r.label}
            </label>)}
          </div>
        </> : form.usedIn.map(id => <p className="text-sm" key={id}>{locationName(context, id)}</p>)}
      </Card>
      <label className={label}>Notes (optional)<textarea value={form.notes} maxLength={600} rows={2}
        className={inputClass} onChange={e => patch({ notes: e.target.value })}/></label>
      {archive && <button type="button" className="min-h-11 text-sm font-medium text-red-800" onClick={archive}>{isDraft ? "Archive draft" : "Archive item"}</button>}
      <div className="inv-save sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-10 rounded-xl border border-slate-200 bg-white p-2 shadow-sm lg:bottom-2">
        {error && <p role="alert" className="mb-2 text-sm text-red-800">{error}</p>}
        <button type="submit" className={buttonClass+" w-full"}>{busy || saveLabel}</button>
      </div>
    </fieldset>
  </form>;
}
