"use client";

import Link from "next/link";
import { useState } from "react";
import { pinStoragePlace, storageAction } from "@/app/actions/inventory";
import { Card, Field, inputClass, secondaryButtonClass as button } from "@/components/ui";
import { ActionForm, Submit } from "./action-form";
import { GroupSummary } from "./nested-list";
import { Icon } from "./icon";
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
  return <div className="space-y-4">
    <Card className="grid gap-3 p-4 sm:grid-cols-2">
      <Field label="Building">
        <select className={inputClass} value={site} onChange={e => { setSite(e.target.value); setArea(""); }}>
          <option value="">All buildings</option>
          {buildings.map(b => <option key={b.id} value={b.id}>{b.campus} · {b.name}</option>)}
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
    <StorageList key={area || site} mapData={mapData} places={visible} locationId={area} reviewer={reviewer} buildings={buildings} />
  </div>;
}

export function StoragePanel(props: StorageProps & { locationId: string }) {
  return <StorageList {...props} />;
}

function StorageList({ places, locationId, reviewer, buildings, mapData }: StorageProps & {
  locationId: string; buildings?: Building[];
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
  const form = locationId && <form className="grid gap-2" onSubmit={e => { e.preventDefault(); void send(locationId, "suggest", e.currentTarget); }}>
    <label>New storage location here<input required name="name" maxLength={90} className={inputClass} placeholder="Cabinet, closet or rack" /></label>
    <button className={button}>Submit for review</button>
  </form>;
  const status = <p role="status" className="text-sm empty:hidden">{busy ? "Working…" : notice}</p>;
  const placeRow = (p: StorageProps["places"][number]) => (
    <div key={p.id} className="st-child st-leaf">
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <strong className="flex min-w-0 items-center gap-2">
            <Icon name="inventory" className="size-4 shrink-0 text-brand" />
            <span className="wrap-anywhere">{p.label}</span>
          </strong>
          {p.approved && <Link href={"/inventory/walk?storage=" + p.id} prefetch={false} className={button + " shrink-0 !px-2"}>Scan here</Link>}
        </div>
        {p.approved ? <>
          <p className="text-sm text-slate-600">{p.contents.join(", ") || "No items yet."}</p>
          <div className="flex flex-wrap items-center gap-3">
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
      </div>
    </div>
  );
  if (!buildings) return <details className="st-branch st-tree">
    <GroupSummary icon="inventory" title="Storage locations" count={places.filter(p => p.approved).length}
      summary={places.some(p => !p.approved) ? "Review pending" : undefined} />
    <fieldset disabled={busy} className="st-contents min-w-0">
      <div className="st-child space-y-2 p-4">{form}{status}</div>
      {places.map(placeRow)}
    </fieldset>
  </details>;
  return <fieldset disabled={busy} className="min-w-0 space-y-3">
    {form && <Card className="p-4">{form}</Card>}
    {status}
    <h2 className="sr-only">Storage locations · {places.length}</h2>
    {places.length ? <div className="st-tree">
      {buildings.map(b => {
        const group = places.filter(p => p.buildingId === b.id);
        return group.length ? <details className="st-branch" key={b.id} open>
          <GroupSummary icon="buildings" title={b.name} summary={b.campus} count={group.length} />
          <div className="st-contents">{group.map(placeRow)}</div>
        </details> : null;
      })}
    </div> : <p className="text-sm text-slate-600">No storage locations here yet.</p>}
  </fieldset>;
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
