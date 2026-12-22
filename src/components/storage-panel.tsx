"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { pinStoragePlace, storageAction } from "@/app/actions/inventory";
import { Card, Field, buttonClass, inputClass, secondaryButtonClass as button } from "@/components/ui";
import { ActionForm, Submit } from "./action-form";
import { GroupSummary } from "./nested-list";
import { Icon } from "./icon";
import { PinPicker } from "./pin-picker";
import { useBackLayer } from "./workspace-back";
import type { storageMapData } from "@/lib/storage-pins";
import type { Building } from "@/lib/inventory";
import type { StorageLocation, storageContents } from "@/lib/inventory-data";

type StorageProps = {
  places: ReturnType<typeof storageContents>;
  reviewer: boolean;
  mapData: Awaited<ReturnType<typeof storageMapData>>;
};
type Place = StorageProps["places"][number];

export function StorageDirectory({ buildings, rooms, building, room, places, reviewer, mapData }: StorageProps & {
  buildings: Building[]; rooms: StorageLocation[]; building?: string; room?: string;
}) {
  const [filter, setFilter] = useState({ site: building ?? "", area: room ?? "" });
  const [destination, setDestination] = useState(filter);
  const [panel, setPanel] = useState<"filter" | "add" | null>(null);
  useBackLayer(!!panel, () => setPanel(null));
  const adding = panel === "add";
  const { site, area } = adding ? destination : filter;
  const setChoice = adding ? setDestination : setFilter;
  const visible = places.filter(p => (!filter.site || p.buildingId === filter.site) && (!filter.area || p.locationId === filter.area));
  const fields = <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
    <Field label="Building">
      <select className={inputClass} required={adding} value={site} onChange={e => setChoice({ site: e.target.value, area: "" })}>
        <option value="">{adding ? "Choose building" : "All buildings"}</option>
        {buildings.map(b => <option key={b.id} value={b.id}>{b.campus} · {b.name}</option>)}
      </select>
    </Field>
    <Field label="Room">
      <select className={inputClass} required={adding} value={area} disabled={!site} onChange={e => setChoice({ site, area: e.target.value })}>
        <option value="">{adding ? "Choose room" : "All rooms"}</option>
        {site && <option value={site}>Building-wide</option>}
        {rooms.filter(r => r.buildingId === site).map(r => <option key={r.id} value={r.id}>{r.room}</option>)}
      </select>
    </Field>
  </div>;

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className={button + " px-3!"} aria-expanded={panel === "filter"}
        onClick={() => setPanel(panel === "filter" ? null : "filter")}>
        <Icon name="settings" className="size-4" /> Filters
        {filter.site && <span className="st-count">{filter.area ? 2 : 1}</span>}
      </button>
      <button type="button" className={buttonClass + " px-3!"} aria-expanded={adding}
        onClick={() => { setDestination(filter); setPanel(adding ? null : "add"); }}>
        <Icon name={adding ? "close" : "plus"} className="size-4" />{adding ? "Cancel" : "Add location"}
      </button>
    </div>
    {panel === "filter" && <Card className="p-4">
      {fields}
      <div className="mt-2 flex items-center justify-between gap-2">
        <button type="button" className="st-link min-h-11" onClick={() => setFilter({ site: "", area: "" })}>Clear filters</button>
        <button type="button" className="st-link min-h-11" onClick={() => setPanel(null)}>Done</button>
      </div>
    </Card>}
    {filter.site && !panel && <button type="button" className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl bg-brand-soft px-3 text-sm font-medium text-brand-dark"
      onClick={() => setFilter({ site: "", area: "" })}>
      <span className="sr-only">Clear filter</span>
      <span className="wrap-anywhere">{filter.area === filter.site ? "Building-wide" : rooms.find(r => r.id === filter.area)?.room || buildings.find(b => b.id === filter.site)?.name}</span>
      <Icon name="close" className="size-4" />
    </button>}
    <StorageList mapData={mapData} places={visible} reviewer={reviewer} buildings={buildings}
      picker={adding && fields} locationId={adding ? destination.area : ""}
      onAdded={() => { setFilter(destination); setPanel(null); }} />
  </div>;
}

export function StoragePanel(props: StorageProps & { locationId: string }) {
  return <StorageList {...props} />;
}

function Supplies({ place }: { place: Place }) {
  const [all, setAll] = useState(false);
  if (!place.contents.length) return <p className="text-sm text-slate-600">No items yet.</p>;
  return <>
    <ul className="divide-y divide-slate-100 text-sm">
      {(all ? place.contents : place.contents.slice(0, 3)).map(item => (
        <li key={item.id}>
          <Link href={`/inventory?storage=${place.id}&item=${item.id}`} prefetch={false}
            className="flex min-h-11 items-center justify-between gap-3 py-2.5 hover:text-brand">
            <span className="min-w-0 wrap-anywhere font-medium">{item.name}</span>
            <span className="max-w-[40%] shrink-0 text-right text-xs text-slate-600">
              {item.spots.map(({ spot, count }, i) => <span key={i} className="block wrap-anywhere">
                {spot && <span className="block">{spot}</span>}
                <span className="text-sm font-semibold text-brand-dark">{count}</span>
              </span>)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
    {place.contents.length > 3 && <button type="button" aria-expanded={all} className="st-link min-h-11" onClick={() => setAll(!all)}>
      {all ? "Show fewer" : `Show all ${place.contents.length} items`}
    </button>}
  </>;
}

function StorageList({ places, locationId, reviewer, buildings, mapData, picker, onAdded }: StorageProps & {
  locationId: string; buildings?: Building[]; picker?: ReactNode; onAdded?: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function send(id: string, action: string, form?: HTMLFormElement) {
    if (!id || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const ok = await storageAction(id, action, form ? String(new FormData(form).get("name")) : "");
      if (ok && form) {
        form.reset();
        onAdded?.();
      }
      setNotice(!ok ? "Check for a duplicate or refresh to see the latest changes."
        : form ? "Submitted for review." : "Review complete.");
    } catch { setNotice("Could not confirm changes. Refresh before trying again."); }
    finally { setBusy(false); }
  }
  const form = <form className="grid min-w-0 grid-cols-1 gap-3" onSubmit={e => { e.preventDefault(); void send(locationId, "suggest", e.currentTarget); }}>
    {picker}
    <Field label="Storage name"><input required name="name" maxLength={90} className={inputClass} placeholder="Cabinet, closet or rack" /></Field>
    <button type="submit" className={button} disabled={!locationId}>Submit for review</button>
  </form>;
  const status = <p role="status" className="text-sm empty:hidden">{busy ? "Working…" : notice}</p>;
  const placeRow = (p: Place) => {
    const count = p.contents.length;
    const label = p.approved ? `${count} ${count === 1 ? "item" : "items"}` : "Pending review";
    return <details key={p.id} className="st-child">
      <GroupSummary nested icon="inventory" title={p.name}
        summary={[p.room, label].filter(Boolean).join(" · ")}
        action={p.approved ? <Link href={"/inventory/walk?storage=" + p.id} prefetch={false} aria-label={`Scan here in ${p.name}`}
          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl px-1.5 text-sm font-semibold text-brand hover:bg-brand-soft sm:px-3">
          <Icon name="camera" className="size-[18px]" /> Scan
        </Link> : undefined} />
      <div className="st-contents bg-white px-3 pb-3 text-sm sm:px-5">
        {p.approved ? <>
          <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-slate-100">
            <Link href={"/inventory?storage=" + p.id} className="st-link inline-flex min-h-11 items-center">View or add supplies</Link>
            {mapData?.pins[p.id] && <Link href={"/map?type=storage&place=" + p.id} className="st-link inline-flex min-h-11 items-center">Show on map</Link>}
          </div>
          <Supplies place={p} />
          {reviewer && mapData && <div className="mt-2"><StoragePinEditor place={p} data={mapData} /></div>}
        </> : reviewer ? (
          <div className="flex flex-wrap gap-2 pt-3">
            <button className={button} onClick={() => send(p.id, "approve")}>Approve</button>
            <button className={button} onClick={() => send(p.id, "reject")}>Reject</button>
          </div>
        ) : <p className="pt-3 text-slate-600">Waiting for approval.</p>}
      </div>
    </details>;
  };
  if (!buildings) return <details className="st-branch st-tree">
    <GroupSummary icon="inventory" title="Storage locations" count={places.filter(p => p.approved).length}
      summary={places.some(p => !p.approved) ? "Review pending" : undefined} />
    <fieldset disabled={busy} className="st-contents min-w-0">
      {places.map(placeRow)}
      <details className="st-child">
        <GroupSummary nested title="Add location" icon="plus" />
        <div className="p-3">{form}</div>
      </details>
      {status}
    </fieldset>
  </details>;
  return <fieldset disabled={busy} className="min-w-0 space-y-3">
    {picker && <Card className="p-4">{form}</Card>}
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
    </div> : !picker && <p className="text-sm text-slate-600">No storage locations here yet.</p>}
  </fieldset>;
}

function StoragePinEditor({ place, data }: {
  place: StorageProps["places"][number]; data: NonNullable<StorageProps["mapData"]>;
}) {
  const plans = data.plans.filter(m => !m.locationId || m.locationId === place.buildingId);
  const pin = data.pins[place.id];
  if (!plans.length) return <Link className="st-link" href="/map#maps">Add a floor plan to pin this spot</Link>;
  return <ActionForm action={pinStoragePlace.bind(null, place.id)}>
    <PinPicker key={JSON.stringify(pin)} initial={pin} maps={plans} storage
      saveAction={<Submit className="w-full">Save pin</Submit>} />
  </ActionForm>;
}
