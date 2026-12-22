"use client";

import Link from "next/link";
import { Icon } from "@/components/icon";
import type { StoragePlace } from "@/lib/inventory-data";
import { supplyMatcher } from "@/lib/walk-find";
import { useState } from "react";
import { Card, buttonClass, secondaryButtonClass as secondary, inputClass } from "@/components/ui";
import { shrink } from "@/components/photo-input";
import { categories, type Building, type Item } from "@/lib/inventory";
import { decideItem, submitItem } from "@/app/actions/inventory";

const blank = { storageId: null as string | null, name: "", category: "", spot: "", notes: "", buildingId: "", replaces: null as string | null };

export default function Directory({ at, reviewing, adding, building, places, initial, buildings, items, reviewer, teach, pinned }: {
  at?: string; reviewing: boolean; adding: boolean; building: string; places: StoragePlace[]; initial: string; buildings: Building[]; items: Item[]; reviewer: boolean; teach: boolean; pinned: string[];
}) {
  const [view, setView] = useState(adding ? "Add" : reviewing ? "Review" : "Find");
  const [query, setQuery] = useState("");
  const [storage, setStorage] = useState(initial);
  const onMap = new Set(pinned);
  const placeById = new Map(places.map(p => [p.id, p]));
  const label = (id: string | null) => id && placeById.get(id)?.label;
  const [site, setSite] = useState(building);
  const [category, setCategory] = useState("");
  const [form, setForm] = useState({ ...blank, buildingId: building, storageId: initial || null });
  const [draftStatus, setDraftStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const campuses = [...new Set(buildings.map(b => b.campus))];
  const place = (id: string) => buildings.find(b => b.id === id)!;
  const pending = items.filter(i => i.state === "pending");
  const matches = supplyMatcher(query);
  const selected = places.find(p => p.id === storage);
  const context = selected?.locationId ?? (site === building && at ? at : buildings.find(b => b.id === site)?.id);
  const results = view === "Review" ? pending : items.filter(i => {
    const b = place(i.buildingId);
    return i.state === "approved" && (!i.storageId || placeById.get(i.storageId)?.buildingId === i.buildingId) &&
      (!storage || storage === i.storageId) && (!site || site === b.campus || site === b.id) &&
      (!category || category === i.category) && (!query.trim() || matches([i.name, label(i.storageId), i.spot, i.notes, i.category, b.campus, b.name].join(" ")));
  });

  function open(tab: string, item?: Item) {
    setForm(item ? { ...item, replaces: item.id } : { ...blank, storageId: selected?.id ?? null,
      buildingId: selected?.buildingId ?? buildings.find(b => b.id === site)?.id ?? "" });
    setDraftStatus("");
    setView(tab);
    setMessage("");
    window.scrollTo(0, 0);
  }

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setMessage("");
    try { setMessage(await action()); }
    catch { setMessage("Could not confirm the result. Check your connection and refresh before retrying."); }
    finally { setBusy(false); }
  }

  return <fieldset disabled={busy} className="min-w-0 space-y-4">
    {view === "Find" && <div className="grid grid-cols-2 gap-2">
      <Link className="flex items-center justify-center gap-2 rounded-xl bg-brand px-2 py-3 text-center font-semibold text-white"
        prefetch={false} href={"/inventory/walk" + (storage ? "?storage=" + storage : context ? "?at=" + context : "")}>
        <Icon name="camera"/>Supply walk
      </Link>
      <Link className="flex items-center justify-center gap-2 rounded-xl bg-brand-soft px-2 py-3 text-center font-semibold text-brand-dark"
        prefetch={false} href={"/inventory/storage" + (context ? "?at=" + context : "")}>
        <Icon name="buildings"/>Storage locations
      </Link>
    </div>}
    <div className="flex flex-wrap gap-2">
      {["Find", "Add", "Review"].map(tab => <button key={tab} className={view === tab ? buttonClass : secondary}
        aria-pressed={view === tab} onClick={() => open(tab)}>
        {tab === "Review" ? "Review (" + pending.length + ")" : tab === "Add" ? "Add item" : "Find items"}
      </button>)}
    </div>
    <div role="status" className="text-sm font-medium">{busy && !draftStatus ? "Working…" : message}</div>
    {view === "Add" ? <Card className="space-y-4 p-4">
      <h2 className="font-semibold">{form.replaces ? "Suggest a change" : "New inventory item"}</h2>
      {teach && !form.replaces && <form className="space-y-3 rounded-xl bg-slate-50 p-3" onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setBusy(true);
        setMessage("");
        void (async () => {
          const photo = data.get("photo");
          if (photo instanceof File && photo.size) {
            setDraftStatus("Preparing photo…");
            const file = await shrink(photo, 960);
            if (file.size > 800000 || file.type !== "image/jpeg") return "Try a smaller JPEG or enter details below.";
            data.set("photo", file);
          } else data.delete("photo");
          if (!data.has("photo") && !String(data.get("description")).trim()) return "Add a photo or description first.";
          setDraftStatus(data.has("photo") ? "Reading photo…" : "Reading description…");
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 18000);
          try {
            const response = await fetch("/api/inventory/draft", {
              method: "POST", body: data, signal: controller.signal, headers: { "X-Steward-Draft": "1" },
            });
            const result = await response.json().catch(() => null);
            const draft = result?.draft;
            if (!response.ok || !draft) return result?.error || "Draft unavailable. Check your sign-in and try again.";
            setForm(f => ({ ...f, name: f.name || draft.name, category: f.category || draft.category || "",
              spot: f.spot || draft.spot, notes: f.notes || draft.notes }));
            return "Draft ready. Check the fields below before submitting.";
          } catch {
            return controller.signal.aborted ? "Upload or recognition timed out. Your details are still here."
              : "Could not reach Steward. Your details are still here.";
          } finally { clearTimeout(timer); }
        })().then(setDraftStatus).catch(() => setDraftStatus("Could not prepare the photo. Try a JPEG."))
          .finally(() => setBusy(false));
      }}>
        <h3 className="font-semibold">Identify a supply</h3>
        <input aria-label="Item photo" className="w-full text-sm" type="file" name="photo" accept="image/*" />
        <textarea name="description" aria-label="Description" className={inputClass} maxLength={800}
          placeholder="Type or use your keyboard mic. Try “AA batteries in the sound booth, second drawer.”" />
        <p className="text-sm">Drafting sends this photo and description to Anthropic. Keep people and private information out of the photo. Steward saves only submitted fields.</p>
        <button className={buttonClass}>Fill in details</button>
        <p role="status" className="text-sm font-medium">{draftStatus}</p>
      </form>}
      <form className="grid gap-4" onSubmit={e => {
        e.preventDefault();
        void run(async () => {
          if (!await submitItem(form)) return "Check the fields and make sure the original item is still current.";
          open("Review");
          return "Submitted for facilities review.";
        });
      }}>
        <label>Item name<input required className={inputClass} maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
        <label>Category<select required className={inputClass} value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
          <option value="">Select category</option>{categories.map(c => <option key={c}>{c}</option>)}
        </select></label>
        <label>Building<select required className={inputClass} value={form.buildingId} onChange={e => setForm({ ...form, storageId: null, buildingId: e.target.value })}>
          <option value="">Select building</option>{buildings.map(b => <option key={b.id} value={b.id}>{b.campus} · {b.name}</option>)}
        </select></label>
        <label>Storage location<select className={inputClass} value={form.storageId || ""}
          onChange={e => setForm({ ...form, storageId: e.target.value || null })}>
          <option value="">Describe manually</option>
          {places.filter(p => p.buildingId === form.buildingId).map(p => <option value={p.id} key={p.id}>{p.label}</option>)}
        </select></label>
        <label>{form.storageId ? "Shelf, bin or directions" : "Storage spot"}<input required className={inputClass} maxLength={180} placeholder="Room, shelf or bin" value={form.spot} onChange={e => setForm({ ...form, spot: e.target.value })} /></label>
        <label>Notes (optional)<textarea className={inputClass} maxLength={600} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
        <button className={buttonClass}>Submit for review</button>
      </form>
    </Card> : <>
      {view === "Find" ? <div className="grid gap-2 sm:grid-cols-2">
        <input type="search" aria-label="Find supplies" placeholder="Search supplies or spots" className={inputClass} value={query} onChange={e => setQuery(e.target.value)} />
        <select aria-label="Campus or building" className={inputClass} value={site} onChange={e => { setSite(e.target.value); setStorage(""); }}>
          <option value="">All campuses</option>
          {campuses.map(c => <optgroup key={c} label={c}><option value={c}>All of {c}</option>
            {buildings.filter(b => b.campus === c).map(b => <option value={b.id} key={b.id}>{b.name}</option>)}</optgroup>)}
        </select>
        <select aria-label="Storage location" className={inputClass} value={storage} onChange={e => setStorage(e.target.value)}>
          <option value="">All storage locations</option>
          {places.filter(p => !site || site === p.buildingId || site === place(p.buildingId).campus)
            .map(p => <option key={p.id} value={p.id}>{place(p.buildingId).name} · {p.label}</option>)}
        </select>
        <select aria-label="Filter by category" className={inputClass} value={category} onChange={e => setCategory(e.target.value)}>
          <option value="">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}
        </select>
      </div> : <p>Pending suggestions stay out of search until a designated reviewer approves them.</p>}
      {!results.length && <p>{view === "Find" ? "No approved items found." : "No suggestions awaiting review."}</p>}
      {results.map(i => {
        const old = items.find(o => o.id === i.replaces);
        const decide = (state: string) => void run(async () =>
          await decideItem(i.id, state) ? "Item " + state + "." : "Item changed or access denied. Check the latest entry.");
        return <Card key={i.id} className="space-y-2 break-words p-4">
          <p className="text-sm text-slate-600">{i.category} · {place(i.buildingId).campus}</p>
          <h2 className="text-lg font-semibold">{i.name}</h2>
          <p>{place(i.buildingId).name} · <strong>{[label(i.storageId), i.storageId && placeById.get(i.storageId)?.name === i.spot ? "" : i.spot].filter(Boolean).join(" · ")}</strong></p>
          {i.notes && <p>{i.notes}</p>}
          {view === "Review" && i.replaces && <p className="text-sm">{old ?
            ["Currently", old.name, old.category, place(old.buildingId).campus, place(old.buildingId).name, label(old.storageId), old.spot, old.notes].join(" · ")
            : "Original changed. Reject this suggestion and resubmit."}</p>}
          <div className="flex flex-wrap gap-2">
            {view === "Find" ? <>
              {i.storageId && onMap.has(i.storageId) && <Link className={secondary} href={"/map?type=storage&place=" + i.storageId}>Show on map</Link>}
              <button className={secondary} onClick={() => open("Add", i)}>Suggest change</button>
              {reviewer && <button className={secondary} onClick={() => { if (confirm("Archive " + i.name + "?")) decide("archived"); }}>Archive</button>}
            </> : reviewer && <>
              <button disabled={!!i.replaces && !old} className={buttonClass} onClick={() => decide("approved")}>Approve</button>
              <button className={secondary} onClick={() => decide("rejected")}>Reject</button>
            </>}
          </div>
        </Card>;
      })}
    </>}
  </fieldset>;
}
