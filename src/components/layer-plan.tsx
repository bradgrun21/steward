"use client";
import { useState } from "react";
import Link from "next/link";
import { ZoomBox } from "./zoom-box";
import { svgPoints } from "@/lib/areas";
import { legends, type Spot, type Layer } from "@/lib/map-layer";
const colors = ["#b12634", "#985009", "#057354", "#526579", "#6147a4"];
export function LayerPlan({ layer, spots, src, name }: { layer: Layer; spots: Spot[]; src: string; name: string }) {
  const [id, select] = useState("");
  const chosen = spots.find((s) => s.id === id) ?? spots[0];
  return (
    <section className="min-w-0">
      <h3 className="font-bold">{name}</h3>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0">
          <ZoomBox>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={name} className="block w-full h-auto" />
            {layer === "cleaning" && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full"
                aria-hidden
              >
                {spots.map((s) => (
                  <polygon
                    key={s.id}
                    points={svgPoints(s.dots!)}
                    vectorEffect="non-scaling-stroke"
                    strokeWidth={chosen === s ? 3 : 1}
                    fill={colors[s.tone]}
                    fillOpacity={chosen === s ? 0.36 : 0.18}
                    stroke={colors[s.tone]}
                    className="cursor-pointer"
                    onClick={() => select(s.id)}
                  />
                ))}
              </svg>
            )}
            {spots.map((s) => (
              <button
                type="button"
                key={s.id}
                aria-pressed={chosen === s}
                aria-label={s.name + " · " + s.detail}
                title={s.name + " · " + s.detail}
                className={
                  "absolute min-h-8 min-w-8 max-w-[42%] truncate rounded-lg border-2 border-white px-1.5 text-xs text-white font-bold shadow " +
                  (chosen === s ? "z-10 ring-2 ring-slate-900" : "hover:z-20")
                }
                style={{
                  background: colors[s.tone],
                  left: s.x * 100 + "%",
                  top: s.y * 100 + "%",
                  transform:
                    "translate(" +
                    (s.x < 0.12 ? "0" : s.x > 0.88 ? "-100%" : "-50%") +
                    "," +
                    (s.y < 0.1 ? "0" : s.y > 0.9 ? "-100%" : "-50%") +
                    ")",
                }}
                onClick={() => select(s.id)}
              >
                {s.dots && <span className="block truncate">{s.name}</span>}
                {s.badge}
              </button>
            ))}
          </ZoomBox>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {legends[layer].map((l, i) => (
              <span key={l}>
                <i className="mr-1 inline-block size-2.5 rounded-full" style={{ background: colors[i] }} />
                {l}
              </span>
            ))}
          </div>
        </div>
        {chosen ? (
          <div className="min-w-0 pt-1">
            <label className="text-xs font-semibold text-slate-600">
              {spots.length} {layer === "cleaning" ? "outlined areas" : "units"} · Select on map or below
              <select
                className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-base text-slate-900"
                value={chosen.id}
                onChange={(e) => select(e.target.value)}
              >
                {spots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.badge}
                  </option>
                ))}
              </select>
            </label>
            <div aria-live="polite" className="mt-3 space-y-2 break-words text-sm">
              <p className="font-bold" style={{ color: colors[chosen.tone] }}>
                {chosen.detail}
              </p>
              {chosen.facts.map((v, i) => (
                <p key={i}>{v}</p>
              ))}
              <div className="flex flex-wrap gap-x-4">
                {chosen.links.map((l) => (
                  <Link key={l.href} href={l.href} className="py-2 font-semibold text-brand hover:underline">
                    {l.label} →
                  </Link>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-600">
            {layer === "cleaning" ? "Draw room outlines under Rooms and areas." : "No matching equipment pinned here."}
          </p>
        )}
      </div>
    </section>
  );
}
