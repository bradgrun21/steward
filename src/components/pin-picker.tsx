"use client";

import { useState } from "react";
import type { MapChoice } from "@/lib/maps";
import { pinClass } from "./pin-map";
import { inputClass } from "./ui";
import { ZoomBox } from "./zoom-box";

type Spot = { mapId: string; x: number; y: number };

/**
 * Tap a map picture to say where the work is. Posts pinMapId, pinX and pinY
 * with the form it sits in (all blank when there is no pin).
 */
export function PinPicker({
  maps,
  initial,
  open = false,
  storage = false,
  saveAction,
}: {
  maps: MapChoice[];
  initial?: { pinMapId: string | null; pinX: number | null; pinY: number | null };
  open?: boolean;
  storage?: boolean;
  saveAction?: React.ReactNode;
}) {
  const start: Spot | null =
    initial?.pinMapId && initial.pinX !== null && initial.pinY !== null && maps.some((m) => m.id === initial.pinMapId)
      ? { mapId: initial.pinMapId, x: initial.pinX, y: initial.pinY }
      : null;
  const [spot, setSpot] = useState<Spot | null>(start);
  const [mapId, setMapId] = useState(start?.mapId ?? maps[0]?.id ?? "");
  if (!maps.length) return null;
  const map = maps.find((m) => m.id === mapId) ?? maps[0];
  const here = spot && spot.mapId === map.id ? spot : null;


  return (
    <details open={open} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium text-brand">
        {spot ? `Pinned on ${maps.find((m) => m.id === spot.mapId)?.name ?? "the map"}` : "Pin it on the map"}
      </summary>
      <input type="hidden" name="pinMapId" value={spot?.mapId ?? ""} />
      <input type="hidden" name="pinX" value={spot ? spot.x.toFixed(4) : ""} />
      <input type="hidden" name="pinY" value={spot ? spot.y.toFixed(4) : ""} />
      <div className="mt-2 space-y-2">
        {maps.length > 1 && (
          <select value={map.id} onChange={(e) => setMapId(e.target.value)} aria-label="Which map" className={inputClass}>
            {maps.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        )}
        <ZoomBox frame="rounded-lg border border-slate-300 bg-white">
        <button
          type="button"
          aria-label={`Tap the spot on ${map.name}`}
          className="relative block w-full cursor-crosshair overflow-hidden"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            if (!box.width || !box.height) return;
            const clamp = (v: number) => Math.min(1, Math.max(0, v));
            setSpot({ mapId: map.id, x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) });
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/files/${map.image}`} alt="" loading="lazy" className="block h-auto w-full" />
          {here && (
            <span
              data-pin
              style={{ left: `${here.x * 100}%`, top: `${here.y * 100}%` }}
              className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 ${pinClass(false, false, false, storage)}`}
            >
              •
            </span>
          )}
        </button>
        </ZoomBox>
        <p className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>{here ? "Tap again to move the pin." : storage ? "Tap the storage location." : "Tap the spot where the work is."}</span>
          {spot && (!saveAction || here) && (
            <button type="button" onClick={() => setSpot(null)} className="font-medium text-red-700 hover:underline">
              Remove pin
            </button>
          )}
        </p>
        {saveAction && (here || (start && !spot) ? <>
          {start && !spot && <p className="text-sm text-red-700">Save to remove this pin.</p>}
          {saveAction}
        </> : null)}
      </div>
    </details>
  );
}
