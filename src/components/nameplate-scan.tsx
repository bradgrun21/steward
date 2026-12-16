"use client";

import { useEffect, useRef, useState } from "react";
import { saveAsset } from "@/app/actions/assets";
import { readPlate, type ScanResult } from "@/app/actions/scan";
import { ASSET_CATEGORIES } from "@/lib/constants";
import type { MapChoice } from "@/lib/maps";
import type { LocationOption } from "@/lib/queries";
import { ActionForm, Submit } from "./action-form";
import { shrink } from "./photo-input";
import { PinPicker } from "./pin-picker";
import { ScanMore, type MoreRead } from "./scan-more";
import { Field, buttonClass, inputClass, secondaryButtonClass } from "./ui";
import { LocationOptions } from "./location-options";

type Read = Extract<ScanResult, { photo: string }>;

// Photos chosen in one go and still waiting their turn. Kept outside the
// component because the form starts fresh after each save.
let waiting: File[] = [];

/**
 * Add equipment from a photo of its nameplate: take the picture, the details
 * are read off it, check them against the photo, save, move to the next unit.
 */
export function NameplateScan({ locations, maps, lastLocation, ai, trades = ASSET_CATEGORIES }: { locations: LocationOption[]; maps: MapChoice[]; lastLocation: string; ai: boolean; trades?: string[] }) {
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [left, setLeft] = useState(0);

  // after a save, carry straight on with the next uploaded photo
  useEffect(() => {
    if (waiting.length) void start(waiting.shift());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function takeWaiting() {
    const file = waiting.shift();
    setLeft(waiting.length);
    return file;
  }

  function onPick(from: HTMLInputElement | null) {
    const files = Array.from(from?.files ?? []).filter((f) => f.type.startsWith("image/")).slice(0, 40);
    if (from) from.value = "";
    if (!files.length) return;
    waiting = files.slice(1);
    void start(files[0]);
  }

  async function start(file: File | undefined) {
    setLeft(waiting.length);
    if (!file) {
      setRead(null);
      return;
    }
    setBusy(true);
    setError(null);
    setRead(null);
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
  }

  const f = read?.fields;

  return (
    <div className="space-y-4">
      <input ref={input} type="file" accept="image/*" capture="environment" onChange={() => onPick(input.current)} className="sr-only" aria-label="Nameplate photo" />
      <input ref={upload} type="file" accept="image/*" multiple onChange={() => onPick(upload.current)} className="sr-only" aria-label="Upload nameplate photos" />
      {!read && (
        <div className="text-center">
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className={`${buttonClass} w-full !py-4 !text-base sm:w-auto sm:!px-10`}>
            {busy ? (ai ? "Reading the nameplate…" : "Uploading…") : "Take a photo of the nameplate"}
          </button>
          <button type="button" disabled={busy} data-upload-plates onClick={() => upload.current?.click()} className={`${secondaryButtonClass} mt-3 w-full sm:ml-3 sm:mt-0 sm:w-auto`}>
            Upload photos you already took
          </button>
          <p className="mt-2 text-sm text-slate-500">
            Choose as many as you like and go through them one at a time.
          </p>
          <p className="mt-2 text-sm text-slate-500">
            Get close, hold the phone straight on, and avoid glare. {ai ? "The make, model, serial number and age are filled in for you to check." : "The photo is kept with the asset; you type the details in."}
          </p>
        </div>
      )}
      {!read && !busy && left > 0 && (
        <p className="text-center">
          <button type="button" data-next-waiting onClick={() => start(waiting.shift())} className={secondaryButtonClass}>
            Go on to the next photo ({left} waiting)
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {error}
        </p>
      )}

      {read && (
        <ActionForm action={saveAsset.bind(null, null)} className="space-y-4">
          <input type="hidden" name="scanPhoto" value={read.photo} />
          {left > 0 && (
            <p role="status" data-waiting className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium text-slate-700">
              {left} more {left === 1 ? "photo" : "photos"} waiting. Save this one and the next opens by itself.
            </p>
          )}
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
                {[...trades, ...(f && !trades.includes(f.category) ? [f.category] : [])].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Location">
              <select name="locationId" defaultValue={lastLocation} className={inputClass}>
                <option value="">Not set</option>
                <LocationOptions locations={locations} />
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
          <ScanMore
            label="Scan another plate or label"
            hint="Some units have a second plate, or the serial number on a separate sticker. Scan each one and the blanks are filled in."
            read={async (file): Promise<MoreRead> => {
              const fd = new FormData();
              fd.set("photo", file);
              const r = await readPlate(fd);
              if ("error" in r) return r;
              const { category: _category, ...values } = r.fields ?? { category: "" };
              return { photo: r.photo, unsure: r.unsure, message: r.message, values };
            }}
            waiting={left}
            takeWaiting={takeWaiting}
          />
          {maps.length > 0 && <PinPicker maps={maps} />}
          <div className="flex flex-wrap gap-3">
            <button type="submit" name="next" value="scan" className={buttonClass}>Save and scan the next one</button>
            <Submit variant="secondary">Save and open it</Submit>
            {left > 0 ? (
              <button type="button" data-skip-photo onClick={() => start(waiting.shift())} className={`${secondaryButtonClass} !border-transparent !shadow-none`}>Skip this photo</button>
            ) : (
              <button type="button" onClick={() => setRead(null)} className={`${secondaryButtonClass} !border-transparent !shadow-none`}>Retake photo</button>
            )}
          </div>
        </ActionForm>
      )}
    </div>
  );
}
