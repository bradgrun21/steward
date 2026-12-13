"use client";

import { useState } from "react";
import { calibrateMap } from "@/app/actions/maps";
import type { MapGeo } from "@/lib/geo";
import { ActionForm, Submit } from "./action-form";
import { pinClass } from "./pin-map";
import { inputClass } from "./ui";

type Spot = { x: number; y: number } | null;

/**
 * One-time GPS setup for a map picture: mark two spots and give the real
 * coordinates of each, either copied from a maps app or by standing there.
 */
export function MapCalibrate({ id, image, geo }: { id: string; image: string; geo: MapGeo | null }) {
  const [spots, setSpots] = useState<{ a: Spot; b: Spot }>({ a: geo?.a ?? null, b: geo?.b ?? null });
  const [coords, setCoords] = useState({
    a: geo ? `${geo.a.lat}, ${geo.a.lng}` : "",
    b: geo ? `${geo.b.lat}, ${geo.b.lng}` : "",
  });
  const [placing, setPlacing] = useState<"a" | "b">(geo ? "a" : "a");
  const [aspect, setAspect] = useState(geo?.aspect ?? 0);
  const [note, setNote] = useState<string | null>(null);

  function here(k: "a" | "b") {
    if (!navigator.geolocation) return setNote("This device can't share its location.");
    setNote("Finding you…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords((c) => ({ ...c, [k]: `${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}` }));
        setNote(`Got it, within about ${Math.max(10, Math.round((pos.coords.accuracy * 3.28) / 5) * 5)} feet.`);
      },
      () => setNote("Your location isn't available. Allow location for this site, or paste coordinates instead."),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  return (
    <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium text-brand">
        {geo ? "GPS is set up for this map (change)" : "Set up GPS for this map"}
      </summary>
      <p className="mt-2 text-sm text-slate-600">
        Once this is done, a phone can drop a pin where you&apos;re standing. Mark two spots far apart, like opposite corners of the property, and give the
        coordinates of each. In a maps app, press and hold the spot and copy the two numbers; or stand on the spot and use your location.
      </p>
      <ActionForm action={calibrateMap.bind(null, id)} className="mt-3 space-y-3">
        <input type="hidden" name="aspect" value={aspect || ""} />
        {(["a", "b"] as const).map((k) => (
          <div key={k} className="grid gap-2 sm:grid-cols-[auto_1fr_auto] sm:items-center">
            <input type="hidden" name={`${k}x`} value={spots[k] ? spots[k]!.x.toFixed(4) : ""} />
            <input type="hidden" name={`${k}y`} value={spots[k] ? spots[k]!.y.toFixed(4) : ""} />
            <button
              type="button"
              onClick={() => setPlacing(k)}
              aria-pressed={placing === k}
              className={`rounded-lg border px-3 py-2 text-sm font-semibold ${placing === k ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-300 bg-white text-slate-700"}`}
            >
              Spot {k.toUpperCase()}: {spots[k] ? "marked" : "tap the picture"}
            </button>
            <input
              name={`${k}coords`}
              value={coords[k]}
              onChange={(e) => setCoords((c) => ({ ...c, [k]: e.target.value }))}
              placeholder="33.4484, -112.0740"
              aria-label={`Coordinates of spot ${k.toUpperCase()}`}
              className={inputClass}
            />
            <button type="button" onClick={() => here(k)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              I&apos;m standing here
            </button>
          </div>
        ))}
        {note && <p role="status" className="text-xs text-slate-600">{note}</p>}
        <button
          type="button"
          aria-label={`Tap where spot ${placing.toUpperCase()} is`}
          className="relative block w-full cursor-crosshair overflow-hidden rounded-lg border border-slate-300 bg-white"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            if (!box.width || !box.height) return;
            const clamp = (v: number) => Math.min(1, Math.max(0, v));
            setAspect(box.width / box.height);
            setSpots((s) => ({ ...s, [placing]: { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) } }));
            if (placing === "a" && !spots.b) setPlacing("b");
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/files/${image}`} alt="" loading="lazy" className="block h-auto w-full" />
          {(["a", "b"] as const).map(
            (k) =>
              spots[k] && (
                <span
                  key={k}
                  style={{ left: `${spots[k]!.x * 100}%`, top: `${spots[k]!.y * 100}%` }}
                  className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 ${pinClass(true)}`}
                >
                  {k.toUpperCase()}
                </span>
              ),
          )}
        </button>
        <div className="flex flex-wrap items-center gap-3">
          <Submit variant="secondary">Save GPS setup</Submit>
          {geo && (
            <button type="submit" name="clear" value="1" className="text-sm font-medium text-red-700 hover:underline">
              Turn GPS off for this map
            </button>
          )}
        </div>
      </ActionForm>
    </details>
  );
}
