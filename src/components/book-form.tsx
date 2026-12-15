"use client";

import { useRef, useState } from "react";
import { readLabel, saveBookItem, type TagRead } from "@/app/actions/book";
import { bookKind } from "@/lib/book";
import type { MapChoice } from "@/lib/maps";
import type { LocationOption } from "@/lib/queries";
import { ActionForm, Submit } from "./action-form";
import { LocationOptions } from "./location-options";
import { PhotoInput, shrink } from "./photo-input";
import { PinPicker } from "./pin-picker";
import { Field, buttonClass, inputClass, secondaryButtonClass } from "./ui";

type Read = Extract<TagRead, { photo: string }>;
export type BookFormItem = {
  id: string;
  title: string;
  locationId: string | null;
  details: Record<string, string>;
  lastDate: string | null;
  dueDate: string | null;
  notes: string | null;
  photos: string[];
  pinMapId: string | null;
  pinX: number | null;
  pinY: number | null;
};

/**
 * Add or change one entry in the building book. A new one starts with a photo:
 * for a label, the details are read off it to check; for a valve or a roof
 * hatch, the photo just shows where it is.
 */
export function BookForm({ kindId, item, locations, maps, ai, at = "" }: { kindId: string; item?: BookFormItem; locations: LocationOption[]; maps: MapChoice[]; ai: boolean; at?: string }) {
  const kind = bookKind(kindId)!;
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [typing, setTyping] = useState(!!item);

  async function onPhoto() {
    const file = input.current?.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.set("kind", kind.id);
      // label print is small, so keep more of the picture than an ordinary photo
      fd.set("photo", await shrink(file, kind.reads ? 2200 : 1600));
      const result = await readLabel(fd);
      if ("error" in result) setError(result.error);
      else setRead(result);
    } catch {
      setError("The photo didn't upload. Check your signal and try again.");
    }
    setBusy(false);
    if (input.current) input.current.value = "";
  }

  const show = typing || !!read;
  const details = read?.details ?? item?.details ?? {};
  const reading = kind.reads && ai;

  return (
    <div className="space-y-4" data-book-form>
      <input ref={input} type="file" accept="image/*" capture="environment" onChange={onPhoto} className="sr-only" aria-label="Photo" />
      {!show && (
        <div className="text-center">
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className={`${buttonClass} w-full !py-4 !text-base sm:w-auto sm:!px-10`}>
            {busy ? (reading ? "Reading the photo…" : "Uploading…") : `Take a photo of ${kind.photoHint}`}
          </button>
          <p className="mt-2 text-sm text-slate-500">
            {reading ? "Get close, hold the phone straight on, and avoid glare. The details are filled in for you to check." : kind.reads ? "The photo is kept with the entry; you type the details in." : "The photo shows the next person exactly where it is."}
          </p>
          <button type="button" data-no-photo onClick={() => setTyping(true)} className="mt-3 text-sm font-medium text-brand hover:underline">
            Continue without a photo
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {error}
        </p>
      )}

      {show && (
        <ActionForm key={read?.photo ?? "typed"} action={saveBookItem.bind(null, item?.id ?? null)} className="space-y-4">
          <input type="hidden" name="kind" value={kind.id} />
          {read && (
            <>
              <input type="hidden" name="readPhoto" value={read.photo} />
              <a href={`/files/${read.photo}`} target="_blank" rel="noreferrer" className="block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/files/${read.photo}`} alt="The photo just taken" className="max-h-80 w-full rounded-lg border border-slate-200 bg-slate-100 object-contain" />
              </a>
              {read.message ? (
                <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{read.message}</p>
              ) : (
                kind.reads && (
                  <p role="status" className="rounded-lg bg-brand-soft px-3 py-2 text-sm font-medium text-brand-dark">
                    Read from the photo. Check each line against it before saving.
                  </p>
                )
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
            </>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={kind.titleLabel} hint={kind.titleHint}>
              <input name="title" required maxLength={200} defaultValue={item?.title ?? read?.title ?? ""} className={inputClass} />
            </Field>
            <Field label="Location">
              <select name="locationId" defaultValue={item?.locationId ?? at} className={inputClass}>
                <option value="">Not set</option>
                <LocationOptions locations={locations} />
              </select>
            </Field>
            {kind.dated && (
              <>
                <Field label={kind.dated.last}>
                  <input name="lastDate" type="date" defaultValue={read?.lastDate || item?.lastDate || ""} className={inputClass} />
                </Field>
                <Field label={kind.dated.due} hint={`Left blank, it's set to ${kind.dated.months} months after the date before it.`}>
                  <input name="dueDate" type="date" defaultValue={read?.dueDate || item?.dueDate || ""} className={inputClass} />
                </Field>
              </>
            )}
            {kind.fields.map((f) => (
              <div key={f.key} className={f.long ? "sm:col-span-2" : ""}>
                <Field label={f.label} hint={f.hint}>
                  {f.options ? (
                    <select name={`d_${f.key}`} defaultValue={details[f.key] ?? ""} className={inputClass}>
                      <option value="">Not set</option>
                      {[...f.options, ...(details[f.key] && !f.options.includes(details[f.key]) ? [details[f.key]] : [])].map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  ) : f.long ? (
                    <textarea name={`d_${f.key}`} rows={3} maxLength={1500} defaultValue={details[f.key] ?? ""} className={inputClass} />
                  ) : (
                    <input name={`d_${f.key}`} maxLength={200} defaultValue={details[f.key] ?? ""} className={inputClass} />
                  )}
                </Field>
              </div>
            ))}
          </div>
          <Field label="Notes">
            <textarea name="notes" rows={3} maxLength={3000} defaultValue={item?.notes ?? ""} className={inputClass} />
          </Field>
          {item && item.photos.length > 0 && (
            <fieldset>
              <legend className="text-sm font-medium text-slate-700">Photos (untick one to remove it)</legend>
              <div className="mt-2 flex flex-wrap gap-3">
                {item.photos.map((p) => (
                  <label key={p} className="relative block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/files/${p}`} alt="" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
                    <input type="checkbox" name="keepPhoto" value={p} defaultChecked className="absolute left-1.5 top-1.5 h-5 w-5 rounded border-slate-300" aria-label="Keep this photo" />
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <PhotoInput name="photos" label={read || item?.photos.length ? "Add more photos" : "Add photos"} />
          {kind.pin && maps.length > 0 && <PinPicker maps={maps} initial={item} open={!!item?.pinMapId} />}
          <div className="flex flex-wrap gap-3">
            {item ? (
              <Submit>Save changes</Submit>
            ) : (
              <>
                <button type="submit" name="next" value="another" className={buttonClass}>
                  Save and add another
                </button>
                <Submit variant="secondary">Save and open it</Submit>
                {read && (
                  <button type="button" onClick={() => setRead(null)} className={`${secondaryButtonClass} !border-transparent !shadow-none`}>
                    Retake photo
                  </button>
                )}
              </>
            )}
          </div>
        </ActionForm>
      )}
    </div>
  );
}
