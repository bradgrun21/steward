"use client";

import { useRef, useState, type ReactNode } from "react";
import { readLabel, saveLocationNote, saveQuickAsset, type TagRead } from "@/app/actions/capture";
import { captureKind, type CaptureKind } from "@/lib/capture";
import type { MapChoice } from "@/lib/maps";
import type { LocationOption } from "@/lib/queries";
import { ActionForm, Submit } from "./action-form";
import { LocationOptions } from "./location-options";
import { PhotoInput, shrink } from "./photo-input";
import { PinPicker } from "./pin-picker";
import { ScanMore, type MoreRead } from "./scan-more";
import { Field, buttonClass, inputClass, secondaryButtonClass } from "./ui";

export type Read = Extract<TagRead, { photo: string }>;
export type NoteItem = {
  id: string;
  title: string;
  locationId: string;
  details: Record<string, string>;
  notes: string | null;
  photos: string[];
  pinMapId: string | null;
  pinX: number | null;
  pinY: number | null;
};

/** The first step of anything added from a photo: take it, and have the label read when it can be. */
export function PhotoStart({ kind, ai, onRead, onSkip }: { kind: CaptureKind; ai: boolean; onRead: (r: Read) => void; onSkip: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reading = kind.reads && ai;

  async function onPhoto(from: HTMLInputElement | null) {
    const file = from?.files?.[0];
    if (from) from.value = "";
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
      else onRead(result);
    } catch {
      setError("The photo didn't upload. Check your signal and try again.");
    }
    setBusy(false);
  }

  return (
    <div className="text-center" data-photo-start>
      <input ref={input} type="file" accept="image/*" capture="environment" onChange={() => onPhoto(input.current)} className="sr-only" aria-label="Photo" />
      <input ref={upload} type="file" accept="image/*" onChange={() => onPhoto(upload.current)} className="sr-only" aria-label="Upload a photo" />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className={`${buttonClass} w-full !py-4 !text-base sm:w-auto sm:!px-10`}>
        {busy ? (reading ? "Reading the photo…" : "Uploading…") : `Take a photo of ${kind.photoHint}`}
      </button>
      <p className="mt-2 text-sm text-slate-500">
        {reading ? "Get close, hold the phone straight on, and avoid glare. The details are filled in for you to check." : kind.reads ? "The photo is kept; you type the details in." : "The photo shows the next person exactly where it is."}
      </p>
      <div className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-2">
        <button type="button" disabled={busy} data-upload-photo onClick={() => upload.current?.click()} className="text-sm font-medium text-brand hover:underline disabled:opacity-50">
          Upload a photo you already took
        </button>
        <button type="button" data-no-photo onClick={onSkip} className="text-sm font-medium text-brand hover:underline">
          Continue without a photo
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-left text-sm font-medium text-red-800">
          {error}
        </p>
      )}
    </div>
  );
}

/** The photo just taken, with what to double-check in it. */
export function ReadResult({ read, kind }: { read: Read; kind: CaptureKind }) {
  return (
    <>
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
  );
}

/** The few questions a kind asks, as form fields named d_<key>. */
export function KindFields({ kind, details }: { kind: CaptureKind; details: Record<string, string> }) {
  return (
    <>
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
            ) : f.date ? (
              <input name={`d_${f.key}`} type="date" defaultValue={details[f.key] ?? ""} className={inputClass} />
            ) : (
              <input name={`d_${f.key}`} maxLength={200} defaultValue={details[f.key] ?? ""} className={inputClass} />
            )}
          </Field>
        </div>
      ))}
    </>
  );
}

/**
 * Add something from a photo. Paint, lamps and roof access are kept on a room
 * or building; extinguishers and shutoffs are added as assets. For a label, the
 * details are read off it to check; for a valve or hatch, the photo shows where.
 */
export function CaptureForm({
  kindId,
  item,
  locations,
  maps,
  ai,
  at = "",
  extra,
}: {
  kindId: string;
  item?: NoteItem;
  locations: LocationOption[];
  maps: MapChoice[];
  ai: boolean;
  at?: string;
  extra?: ReactNode;
}) {
  const kind = captureKind(kindId)!;
  const [read, setRead] = useState<Read | null>(null);
  const [typing, setTyping] = useState(!!item);
  const asset = kind.home === "asset";
  const details = read?.details ?? item?.details ?? {};

  if (!typing && !read) return <PhotoStart kind={kind} ai={ai} onRead={setRead} onSkip={() => setTyping(true)} />;
  return (
    <ActionForm key={read?.photo ?? "typed"} action={asset ? saveQuickAsset : saveLocationNote.bind(null, item?.id ?? null)} className="space-y-4">
      <div data-capture-form className="space-y-4">
        <input type="hidden" name="kind" value={kind.id} />
        {read && <input type="hidden" name="readPhoto" value={read.photo} />}
        {read && <ReadResult read={read} kind={kind} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={kind.titleLabel} hint={kind.titleHint}>
            <input name="title" required maxLength={200} defaultValue={item?.title ?? read?.title ?? ""} className={inputClass} />
          </Field>
          <Field label={asset ? "Location" : "Room or building"}>
            <select name="locationId" required={!asset} defaultValue={item?.locationId ?? at} className={inputClass}>
              <option value="">{asset ? "Not set" : "Choose one"}</option>
              <LocationOptions locations={locations} />
            </select>
          </Field>
          <KindFields kind={kind} details={details} />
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
        {read && kind.reads && (
          <ScanMore
            hint={kind.id === "extinguisher" ? "The inspection tag and the label on the cylinder each say different things. Scan both." : "More than one label? Scan each one and the blanks are filled in."}
            read={async (file): Promise<MoreRead> => {
              const fd = new FormData();
              fd.set("kind", kind.id);
              fd.set("photo", file);
              const r = await readLabel(fd);
              if ("error" in r) return r;
              return { photo: r.photo, unsure: r.unsure, message: r.message, values: { title: r.title, ...Object.fromEntries(Object.entries(r.details).map(([k, v]) => [`d_${k}`, v])) } };
            }}
          />
        )}
        {(!asset || !read) && <PhotoInput name="photos" multiple={!asset} label={asset ? "Add a photo" : read || item?.photos.length ? "Add more photos" : "Add photos"} />}
        {kind.pin && maps.length > 0 && <PinPicker maps={maps} initial={item} open={!!item?.pinMapId} />}
        {extra}
        <div className="flex flex-wrap gap-3">
          {item ? (
            <Submit>Save changes</Submit>
          ) : (
            <>
              <button type="submit" name="next" value="another" className={buttonClass}>
                Save and add another
              </button>
              <Submit variant="secondary">{asset ? "Save and open it" : "Save"}</Submit>
              {read && (
                <button type="button" onClick={() => setRead(null)} className={`${secondaryButtonClass} !border-transparent !shadow-none`}>
                  Retake photo
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </ActionForm>
  );
}
