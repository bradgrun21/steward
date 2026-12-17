"use client";

import { useState } from "react";
import { saveArea } from "@/app/actions/maps";
import { MAX_DOTS, MIN_DOTS, svgPoints, type Dot } from "@/lib/areas";
import { ActionForm, Submit } from "./action-form";
import { ZoomBox } from "./zoom-box";
import { Field, inputClass, secondaryButtonClass } from "./ui";

type Room = { id: string; label: string; drawn: boolean };

/** Tap the corners of a room on a map picture; the shape shades in once there are three. */
export function AreaDraw({ mapId, image, name, rooms, others }: { mapId: string; image: string; name: string; rooms: Room[]; others: { id: string; dots: Dot[] }[] }) {
  const firstNew = rooms.find((r) => !r.drawn) ?? rooms[0];
  const [room, setRoom] = useState(firstNew?.id ?? "");
  const [dots, setDots] = useState<Dot[]>([]);
  if (!rooms.length) return null;
  const left = MIN_DOTS - dots.length;
  return (
    <details className="no-print mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" data-area-draw>
      <summary className="cursor-pointer text-sm font-medium text-brand">Outline a room or area</summary>
      <ActionForm action={saveArea.bind(null, mapId)} className="mt-2 space-y-3">
        <input type="hidden" name="dots" value={JSON.stringify(dots)} />
        <Field label="Which room or area">
          <select name="locationId" value={room} onChange={(e) => setRoom(e.target.value)} className={inputClass}>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
                {r.drawn ? " (outlined, this replaces it)" : ""}
              </option>
            ))}
          </select>
        </Field>
        <ZoomBox frame="rounded-lg border border-slate-300 bg-white">
        <button
          type="button"
          aria-label={`Tap each corner of the room on ${name}`}
          className="relative block w-full cursor-crosshair touch-manipulation overflow-hidden"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            if (!box.width || !box.height || dots.length >= MAX_DOTS) return;
            const clamp = (v: number) => Math.min(1, Math.max(0, v));
            setDots([...dots, { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) }]);
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/files/${image}`} alt="" loading="lazy" className="block h-auto w-full" />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
            {others
              .filter((o) => o.id !== room)
              .map((o) => (
                <polygon key={o.id} points={svgPoints(o.dots)} vectorEffect="non-scaling-stroke" className="fill-slate-500/15 stroke-slate-500" strokeWidth={1} />
              ))}
            {dots.length >= 2 && (
              <polygon
                data-drawing
                points={svgPoints(dots)}
                vectorEffect="non-scaling-stroke"
                className={dots.length >= MIN_DOTS ? "fill-emerald-500/35 stroke-emerald-800" : "fill-none stroke-emerald-800"}
                strokeWidth={2}
              />
            )}
          </svg>
          {dots.map((d, i) => (
            <span
              key={i}
              data-dot
              style={{ left: `${d.x * 100}%`, top: `${d.y * 100}%` }}
              className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-emerald-800 shadow"
            />
          ))}
        </button>
        </ZoomBox>
        <p className="text-xs text-slate-500" aria-live="polite">
          {dots.length === 0
            ? "Tap each corner of the room, going around it in order. It shades in after three dots; add as many as the shape needs."
            : left > 0
              ? `${dots.length} dot${dots.length === 1 ? "" : "s"}. ${left} more to make a shape.`
              : `${dots.length} dots. Keep tapping to add corners, or save.`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Submit>Save outline</Submit>
          <button type="button" className={secondaryButtonClass} disabled={!dots.length} onClick={() => setDots(dots.slice(0, -1))}>
            Undo last dot
          </button>
          <button type="button" className={secondaryButtonClass} disabled={!dots.length} onClick={() => setDots([])}>
            Start over
          </button>
        </div>
      </ActionForm>
    </details>
  );
}
