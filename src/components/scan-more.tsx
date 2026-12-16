"use client";

import { useRef, useState } from "react";
import { mergeReading } from "@/lib/merge-reading";
import { shrink } from "./photo-input";
import { secondaryButtonClass } from "./ui";

export type MoreRead = { error: string } | { photo: string; values: Record<string, string>; unsure: string[]; message: string | null };

type Entry = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * Inside a form that was started from one photo: take another (a second label,
 * the other side of a tag) and add what it says to the blanks still empty.
 * Every photo is kept. `read` uploads the photo and returns what it says, keyed
 * by the form's field names.
 */
export function ScanMore({
  read,
  label = "Scan another label",
  hint,
  waiting = 0,
  takeWaiting,
}: {
  read: (file: File) => Promise<MoreRead>;
  label?: string;
  hint?: string;
  /** photos already chosen and waiting their turn, when this form is one of a batch */
  waiting?: number;
  takeWaiting?: () => File | undefined;
}) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [photos, setPhotos] = useState<string[]>([]);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [unsure, setUnsure] = useState<string[]>([]);

  async function onPick(from: HTMLInputElement | null) {
    const files = Array.from(from?.files ?? []).slice(0, 6);
    if (from) from.value = "";
    for (const file of files) await add(file);
  }

  async function add(file: File | undefined) {
    const form = box.current?.closest("form");
    if (!file || !form) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await read(await shrink(file, 2200));
      if ("error" in result) setNote({ text: result.error, bad: true });
      else {
        setPhotos((p) => [...p, result.photo]);
        const fields = new Map<string, Entry>();
        for (const el of Array.from(form.elements)) {
          if ((el instanceof HTMLInputElement && !["hidden", "file", "checkbox", "radio", "submit"].includes(el.type)) || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
            if (el.name) fields.set(el.name, el);
          }
        }
        const changes = mergeReading(Object.fromEntries([...fields].map(([n, el]) => [n, el.value])), result.values);
        let filled = 0;
        for (const [name, value] of Object.entries(changes)) {
          const el = fields.get(name)!;
          // a choice list only takes a value it offers
          if (el instanceof HTMLSelectElement && !Array.from(el.options).some((o) => o.value === value)) continue;
          el.value = value;
          filled++;
        }
        setUnsure((u) => [...new Set([...u, ...result.unsure])]);
        setNote({
          text: result.message ?? (filled ? `Photo kept. ${filled} more ${filled === 1 ? "detail" : "details"} filled in from it; check ${filled === 1 ? "it" : "them"} against the photo.` : "Photo kept. It had nothing new to fill in."),
        });
      }
    } catch {
      setNote({ text: "The photo didn't upload. Check your signal and try again.", bad: true });
    }
    setBusy(false);
  }

  return (
    <div ref={box} data-scan-more className="space-y-2 rounded-lg border border-dashed border-slate-300 p-3">
      <input ref={input} type="file" accept="image/*" capture="environment" onChange={() => onPick(input.current)} className="sr-only" aria-label="Another photo" />
      <input ref={upload} type="file" accept="image/*" multiple onChange={() => onPick(upload.current)} className="sr-only" aria-label="Upload another photo" />
      {photos.map((p) => (
        <input key={p} type="hidden" name="morePhotos" value={p} />
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className={secondaryButtonClass}>
          {busy ? "Reading…" : label}
        </button>
        <button type="button" disabled={busy} data-scan-more-upload onClick={() => upload.current?.click()} className="text-sm font-medium text-brand hover:underline disabled:opacity-50">
          Upload a saved photo
        </button>
        {waiting > 0 && takeWaiting && (
          <button type="button" disabled={busy} data-scan-more-next onClick={() => add(takeWaiting())} className="text-sm font-medium text-brand hover:underline disabled:opacity-50">
            The next photo is this unit too
          </button>
        )}
        {photos.map((p) => (
          <a key={p} href={`/files/${p}`} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/files/${p}`} alt="Another photo" className="h-14 w-14 rounded-lg border border-slate-200 object-cover" />
          </a>
        ))}
      </div>
      {hint && !note && <p className="text-sm text-slate-500">{hint}</p>}
      {note && (
        <p role={note.bad ? "alert" : "status"} data-scan-more-note className={`rounded-lg px-3 py-2 text-sm font-medium ${note.bad ? "bg-red-50 text-red-800" : "bg-brand-soft text-brand-dark"}`}>
          {note.text}
        </p>
      )}
      {unsure.length > 0 && (
        <ul className="list-disc rounded-lg border border-amber-300 bg-amber-50 py-2 pl-8 pr-3 text-sm text-amber-900">
          {unsure.map((u) => (
            <li key={u}>{u}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
