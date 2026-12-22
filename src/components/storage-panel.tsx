"use client";

import Link from "next/link";
import { useState } from "react";
import { pinStoragePlace, storageAction } from "@/app/actions/inventory";
import { Card, Field, inputClass, secondaryButtonClass as button } from "@/components/ui";
import { ActionForm, Submit } from "./action-form";
import { PinPicker } from "./pin-picker";
import type { storageMapData } from "@/lib/storage-pins";
import type { Building } from "@/lib/inventory";
import type { StorageLocation, storageContents } from "@/lib/inventory-data";

type StorageProps = {
  places: ReturnType<typeof storageContents>;
  reviewer: boolean;
  mapData: Awaited<ReturnType<typeof storageMapData>>;
};

export function StorageDirectory({ buildings, rooms, building, room, places, reviewer, mapData }: StorageProps & {
  buildings: Building[]; rooms: StorageLocation[]; building?: string; room?: string;
}) {
  const [site, setSite] = useState(building ?? "");
  const [area, setArea] = useState(room ?? "");
  const visible = places.filter(p => (!site || p.buildingId === site) && (!area || p.locationId === area));
  const labels = new Map(buildings.map(b => [b.id, b.campus + " · " + b.name]));
  return <div className="space-y-4">
    <Card className="grid gap-3 p-4 sm:grid-cols-2">
      <Field label="Building">
        <select className={inputClass} value={site} onChange={e => { setSite(e.target.value); setArea(""); }}>
          <option value="">All buildings</option>
          {buildings.map(b => <option key={b.id} value={b.id}>{labels.get(b.id)}</option>)}
        </select>
      </Field>
      <Field label="Room">
        <select className={inputClass} value={area} disabled={!site} onChange={e => setArea(e.target.value)}>
          <option value="">All rooms</option>
          {site && <option value={site}>Building-wide</option>}
          {rooms.filter(r => r.buildingId === site).map(r => <option key={r.id} value={r.id}>{r.room}</option>)}
        </select>
      </Field>
      {!area && <p className="text-sm text-slate-600 sm:col-span-2">
        {site ? "Choose a room to add storage. For a hallway or shared closet, choose Building-wide."
          : "To add a storage location, choose its building first."}
      </p>}
    </Card>
    <Card className="p-4">
      <h2 className="font-semibold">Storage locations · {visible.length}</h2>
      <StorageList key={area || site} mapData={mapData} places={visible} locationId={area} reviewer={reviewer} labels={labels} />
    </Card>
  </div>;
}

export function StoragePanel(props: StorageProps & { locationId: string }) {
  return <details className="rounded-2xl border border-slate-200 bg-white p-4">
    <summary className="cursor-pointer font-semibold">Storage locations · {props.places.filter(p => p.approved).length}
      {props.places.some(p => !p.approved) && " · Review pending"}</summary>
    <StorageList {...props} />
  </details>;
}

function StorageList({ places, locationId, reviewer, labels, mapData }: StorageProps & {
  locationId: string; labels?: Map<string, string>;
}) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function send(id: string, action: string, form?: HTMLFormElement) {
    setBusy(true);
    setNotice("");
    try {
      const ok = await storageAction(id, action, form ? String(new FormData(form).get("name")) : "");
      if (ok) form?.reset();
      setNotice(!ok ? "Check for a duplicate or refresh to see the latest changes."
        : form ? "Submitted for review." : "Review complete.");
    } catch { setNotice("Could not confirm changes. Refresh before trying again."); }
    finally { setBusy(false); }
  }
  return (
    <fieldset disabled={busy} className="mt-3 min-w-0 space-y-3">
      {locationId && <form className="grid gap-2" onSubmit={e => { e.preventDefault(); void send(locationId, "suggest", e.currentTarget); }}>
        <label>New storage location here<input required name="name" maxLength={90} className={inputClass} placeholder="Cabinet, closet or rack" /></label>
        <button className={button}>Submit for review</button>
      </form>}
      {!places.length && !locationId && <p className="text-sm text-slate-600">No storage locations here yet.</p>}
      {places.map(p => <div key={p.id} className="space-y-2 break-words border-t pt-3">
        {labels && <p className="text-sm text-slate-600">{labels.get(p.buildingId)}</p>}
        <strong>{p.label}</strong>
        {p.approved ? <>
          <p className="text-sm">{p.contents.join(", ") || "No approved items yet."}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Link href={"/inventory/walk?storage=" + p.id} prefetch={false} className={button}>Scan here</Link>
            <Link href={"/inventory?storage=" + p.id} className="text-sm font-medium text-brand underline">View or add supplies</Link>
            {mapData?.pins[p.id] && <Link href={"/map?type=storage&place=" + p.id} className="st-link">Show on map</Link>}
          </div>
          {reviewer && mapData && <StoragePinEditor place={p} data={mapData} />}
        </> : <div className="flex flex-wrap items-center gap-2">
          Pending review
          {reviewer && <>
            <button className={button} onClick={() => send(p.id, "approve")}>Approve</button>
            <button className={button} onClick={() => send(p.id, "reject")}>Reject</button>
          </>}
        </div>}
      </div>)}
      <p role="status" className="text-sm">{busy ? "Working…" : notice}</p>
    </fieldset>
  );
}

function StoragePinEditor({ place, data }: {
  place: StorageProps["places"][number]; data: NonNullable<StorageProps["mapData"]>;
}) {
  const plans = data.plans.filter(m => !m.locationId || m.locationId === place.buildingId);
  const pin = data.pins[place.id];
  if (!plans.length) return <Link className="st-link" href="/map#maps">Add a floor plan to pin this spot</Link>;
  return <ActionForm action={pinStoragePlace.bind(null, place.id)}>
    <PinPicker key={JSON.stringify(pin)} initial={pin} maps={plans}
      storageActions={<Submit className="w-full">Save pin</Submit>} />
  </ActionForm>;
}
