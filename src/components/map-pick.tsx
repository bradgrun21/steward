"use client";

import { useState, useTransition } from "react";
import { toggleCleanRoomOnMap } from "@/app/actions/cleaning";
import { middle, svgPoints, type Dot } from "@/lib/areas";
import { ZoomBox } from "./zoom-box";

type Area = { id: string; name: string; dots: Dot[]; on: boolean };

/** Floor plans where a click on a room adds it to the day's cleaning, and a second click takes it off. */
export function MapPick({ day, maps }: { day: string; maps: { id: string; name: string; src: string; areas: Area[] }[] }) {
  const [flipped, setFlipped] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const tap = (id: string) => {
    if (flipped.includes(id)) return;
    setFlipped((f) => [...f, id]);
    setError(null);
    start(async () => {
      const r = await toggleCleanRoomOnMap(day, id);
      if (r?.error) setError(r.error);
      setFlipped((f) => f.filter((x) => x !== id));
    });
  };
  return (
    <div className="space-y-4" data-map-pick={day}>
      <p className="text-sm text-slate-600">Click a room to add it to this day. Click a green room to take it off.</p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {maps.map((m) => (
        <figure key={m.id}>
          <ZoomBox>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.src} alt={`Map: ${m.name}`} className="block h-auto w-full" />
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
              {m.areas.map((a) => {
                const on = a.on !== flipped.includes(a.id);
                return (
                  <polygon
                    key={a.id}
                    data-pick={a.name}
                    data-on={on ? "1" : "0"}
                    role="button"
                    tabIndex={0}
                    aria-label={`${a.name}: ${on ? "on the list, click to take off" : "click to add"}`}
                    aria-pressed={on}
                    points={svgPoints(a.dots)}
                    vectorEffect="non-scaling-stroke"
                    strokeWidth={on ? 2 : 1}
                    className={`cursor-pointer outline-none focus-visible:stroke-[3] ${on ? "fill-emerald-500/40 stroke-emerald-800 hover:fill-emerald-500/55" : "fill-slate-400/10 stroke-slate-500 hover:fill-sky-400/30"}`}
                    onClick={() => tap(a.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        tap(a.id);
                      }
                    }}
                  />
                );
              })}
            </svg>
            {m.areas.map((a) => {
              const on = a.on !== flipped.includes(a.id);
              const c = middle(a.dots);
              return (
                <span key={a.id} style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }} className={`pointer-events-none absolute max-w-[40%] -translate-x-1/2 -translate-y-1/2 truncate rounded px-1.5 py-0.5 text-[11px] font-semibold leading-tight shadow-sm ${on ? "bg-white/95 text-emerald-950" : "bg-white/80 text-slate-600"}`}>
                  {on ? "✓ " : ""}{a.name}
                </span>
              );
            })}
          </ZoomBox>
          <figcaption className="mt-1 text-xs font-medium text-slate-700">{m.name}</figcaption>
        </figure>
      ))}
    </div>
  );
}
