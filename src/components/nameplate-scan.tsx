"use client";

import { useRef, useState } from "react";
import { saveAsset } from "@/app/actions/assets";
import { readPlate, type ScanResult } from "@/app/actions/scan";
import { ASSET_CATEGORIES } from "@/lib/constants";
import { gpsToSpot } from "@/lib/geo";
import type { MapChoice } from "@/lib/maps";
import type { LocationOption } from "@/lib/queries";
import { ActionForm, Submit } from "./action-form";
import { shrink } from "./photo-input";
import { PinPicker } from "./pin-picker";
import { Field, buttonClass, inputClass, secondaryButtonClass } from "./ui";

type Read = Extract<ScanResult, { photo: string }>;
type Gps = { lat: number; lng: number; accuracy: number };

/**
 * Add equipment from a photo of its nameplate: take the picture, the details
 * are read off it, check them against the photo, save, move to the next unit.
 */
export function NameplateScan({ locations, maps, lastLocation, ai }: { locations: LocationOption[]; maps: MapChoice[]; lastLocation: string; ai: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [gps, setGps] = useState<Gps | null>(null);

  async function onPhoto() {
    const file = input.current?.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    setRead(null);
    setGps(null);
    // ask for the location while the photo uploads; it's fine if it never arrives
    navigator.geolocation?.getCurrentPosition(
      (pos) => setGps({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => {},
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
    try {
      const fd = new FormData();
      // nameplate print is small, so keep more of the picture than an ordinary photo
      fd.set("photo", await shrink(file, 2200));
      const result = await readPlate(fd);
      if ("error" in result) setError(result.error);
      else setRead(result);
    } catch {
      setError("The photo didn't upload. Check your signal and try again.");
    }
    setBusy(false);
    if (input.current) input.current.value = "";
  }

  let spot: { pinMapId: string; pinX: number; pinY: number } | undefined;
  if (gps)
    for (const m of maps) {
      const at = m.geo ? gpsToSpot(m.geo, gps.lat, gps.lng) : null;
      if (at) {
        spot = { pinMapId: m.id, pinX: at.x, pinY: at.y };
        break;
      }
    }
  const f = read?.fields;

  return (
    <div className="space-y-4">
      <input ref={input} type="file" accept="image/*" capture="environment" onChange={onPhoto} className="sr-only" aria-label="Nameplate photo" />
      {!read && (
        <div className="text-center">
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className={`${buttonClass} w-full !py-4 !text-base sm:w-auto sm:!px-10`}>
            {busy ? (ai ? "Reading the nameplate…" : "Uploading…") : "Take a photo of the nameplate"}
          </button>
          <p className="mt-2 text-sm text-slate-500">
            Get close, hold the phone straight on, and avoid glare. {ai ? "The make, model, serial number and age are filled in for you to check." : "The photo is kept with the asset; you type the details in."}
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {error}
        </p>
      )}

      {read && (
        <ActionForm action={saveAsset.bind(null, null)} className="space-y-4">
          <input type="hidden" name="scanPhoto" value={read.photo} />
          <input type="hidden" name="lat" value={gps ? gps.lat.toFixed(6) : ""} />
          <input type="hidden" name="lng" value={gps ? gps.lng.toFixed(6) : ""} />
          <a href={`/files/${read.photo}`} target="_blank" rel="noreferrer" className="block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/files/${read.photo}`} alt="The nameplate photo" className="max-h-80 w-full rounded-lg border border-slate-200 bg-slate-100 object-contain" />
          </a>
          {read.message ? (
            <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{read.message}</p>
          ) : (
            <p role="status" className="rounded-lg bg-brand-soft px-3 py-2 text-sm font-medium text-brand-dark">
              Read from the photo. Check each line against the plate before saving.
            </p>
          )}
          {read.unsure.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p className="font-semibold">Double-check these:</p>
              <ul className="mt-1 list-disc pl-5">
                {read.unsure.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </div>
          )}
          <Field label="Name" hint="Add which one it is, e.g. “RTU 3 (Sanctuary)”.">
            <input name="name" required maxLength={200} defaultValue={f?.name ?? ""} placeholder="e.g. Rooftop unit 3 (Sanctuary)" className={inputClass} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category">
              <select name="category" defaultValue={f?.category ?? "HVAC"} className={inputClass}>
                {[...ASSET_CATEGORIES, ...(f && !ASSET_CATEGORIES.includes(f.category) ? [f.category] : [])].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Location">
              <select name="locationId" defaultValue={lastLocation} className={inputClass}>
                <option value="">Not set</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.label}</option>
                ))}
              </select>
            </Field>
            <Field label="Manufacturer">
              <input name="manufacturer" maxLength={120} defaultValue={f?.manufacturer ?? ""} className={inputClass} />
            </Field>
            <Field label="Model">
              <input name="model" maxLength={120} defaultValue={f?.model ?? ""} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Serial number">
              <input name="serialNumber" maxLength={120} defaultValue={f?.serialNumber ?? ""} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Installed" hint={f?.installDate ? "Set to the year it was built. Change it if you know the install date." : undefined}>
              <input name="installDate" type="date" defaultValue={f?.installDate ?? ""} className={inputClass} />
            </Field>
            <Field label="Expected life (years)">
              <input name="expectedLifeYears" type="number" min={0} max={200} className={inputClass} />
            </Field>
            <Field label="Replacement cost ($)">
              <input name="replacementCost" inputMode="numeric" className={inputClass} />
            </Field>
          </div>
          <Field label="Notes">
            <textarea name="notes" rows={4} defaultValue={f?.notes ?? ""} className={inputClass} />
          </Field>
          {maps.length > 0 && <PinPicker key={spot ? `${spot.pinMapId}|${spot.pinX}|${spot.pinY}` : "none"} maps={maps} initial={spot} open={!!spot} />}
          {gps && (
            <p className="text-xs text-slate-500">
              Location saved with this asset, within about {Math.max(10, Math.round((gps.accuracy * 3.28) / 5) * 5)} feet
              {spot ? ", and pinned on the map above. Tap the picture to adjust." : "."}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="submit" name="next" value="scan" className={buttonClass}>Save and scan the next one</button>
            <Submit variant="secondary">Save and open it</Submit>
            <button type="button" onClick={() => setRead(null)} className={`${secondaryButtonClass} !border-transparent !shadow-none`}>Retake photo</button>
          </div>
        </ActionForm>
      )}
    </div>
  );
}
