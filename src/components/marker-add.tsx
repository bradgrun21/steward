"use client";

import { ZoomBox } from "./zoom-box";
import { useState } from "react";
import { addMarker } from "@/app/actions/maps";
import { SAFETY_KINDS, safetyKind } from "@/lib/safety";
import { ActionForm, Submit } from "./action-form";
import { pinClass } from "./pin-map";
import { Field, inputClass } from "./ui";

/** Tap a map picture to mark a shutoff, panel, extinguisher and so on. */
export function MarkerAdd({ mapId, image, name }: { mapId: string; image: string; name: string }) {
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const [kind, setKind] = useState<string>(SAFETY_KINDS[0].id);
  return (
    <details className="no-print mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium text-brand">Mark a shutoff or safety item</summary>
      <ActionForm action={addMarker.bind(null, mapId)} className="mt-2 space-y-3">
        <input type="hidden" name="x" value={spot ? spot.x.toFixed(4) : ""} />
        <input type="hidden" name="y" value={spot ? spot.y.toFixed(4) : ""} />
        <ZoomBox frame="rounded-lg border border-slate-300 bg-white">
        <button
          type="button"
          aria-label={`Tap where it is on ${name}`}
          className="relative block w-full cursor-crosshair overflow-hidden"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            if (!box.width || !box.height) return;
            const clamp = (v: number) => Math.min(1, Math.max(0, v));
            setSpot({ x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) });
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/files/${image}`} alt="" loading="lazy" className="block h-auto w-full" />
          {spot && (
            <span
              data-marker
              style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }}
              className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 ${pinClass(false, false, true)}`}
            >
              {safetyKind(kind).code}
            </span>
          )}
        </button>
        </ZoomBox>
        <p className="text-xs text-slate-500">{spot ? "Tap again to move it." : "Tap the spot where it is."}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="What it is">
            <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className={inputClass}>
              {SAFETY_KINDS.map((k) => (
                <option key={k.id} value={k.id}>{k.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Label">
            <input name="label" maxLength={80} placeholder="e.g. Main water, north wall" className={inputClass} />
          </Field>
        </div>
        <Field label="How to find or use it (optional)">
          <input name="note" maxLength={300} placeholder="e.g. Behind the grey door; needs the square key" className={inputClass} />
        </Field>
        <Submit>Add to the map</Submit>
      </ActionForm>
    </details>
  );
}
