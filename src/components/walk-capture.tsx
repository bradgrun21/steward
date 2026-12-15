"use client";

import { useEffect, useRef, useState } from "react";
import { addFinding } from "@/app/actions/walkthroughs";
import { shrink } from "./photo-input";
import { buttonClass, inputClass, secondaryButtonClass } from "./ui";

type Picked = { file: File; url: string };

/**
 * The capture screen for a walkthrough. Take or choose as many photos as you
 * like; they collect in a tray. Save them as one item (several photos of the
 * same problem) or as one item per photo (a batch from the camera roll).
 */
export function WalkCapture({
  walkthroughId,
  rooms,
  defaultRoom,
}: {
  walkthroughId: string;
  rooms: { id: string; label: string }[];
  defaultRoom: string;
}) {
  const [picked, setPicked] = useState<Picked[]>([]);
  const [room, setRoom] = useState(defaultRoom);
  const [note, setNote] = useState("");
  const [separate, setSeparate] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const pickedRef = useRef(picked);
  useEffect(() => {
    pickedRef.current = picked;
  }, [picked]);
  useEffect(() => () => pickedRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  async function add(input: HTMLInputElement | null) {
    const files = Array.from(input?.files ?? []);
    if (input) input.value = "";
    if (!files.length) return;
    setError(null);
    setSaved(null);
    setBusy("Preparing photos…");
    const next: Picked[] = [];
    for (const f of files.slice(0, 60)) {
      const small = await shrink(f);
      next.push({ file: small, url: URL.createObjectURL(small) });
    }
    // a big batch from the library is almost always separate problems
    if (pickedRef.current.length === 0 && next.length > 3) setSeparate(true);
    setPicked((p) => [...p, ...next]);
    setBusy(null);
  }

  function drop(url: string) {
    URL.revokeObjectURL(url);
    setPicked((p) => p.filter((x) => x.url !== url));
  }

  async function save() {
    setError(null);
    setSaved(null);
    if (!picked.length && !note.trim()) {
      setError("Add a photo or a note first.");
      return;
    }
    // one request per item keeps each upload small and survives a weak signal
    const groups = separate && picked.length > 1 ? picked.map((p) => [p]) : [picked];
    let done = 0;
    for (const group of groups) {
      setBusy(groups.length > 1 ? `Uploading ${done + 1} of ${groups.length}…` : "Uploading…");
      const fd = new FormData();
      fd.set("locationId", room);
      fd.set("note", note);
      for (const p of group) fd.append("photos", p.file, p.file.name);
      let result: { ok?: true; error?: string };
      try {
        result = await addFinding(walkthroughId, fd);
      } catch {
        result = { error: "The upload didn't go through. Check your signal and tap Save again." };
      }
      if (result.error) {
        // keep what hasn't uploaded so nothing is lost
        const left = groups.slice(done).flat();
        setPicked(left);
        setError(done ? `${done} saved. ${result.error}` : result.error);
        setBusy(null);
        return;
      }
      group.forEach((p) => URL.revokeObjectURL(p.url));
      done++;
    }
    setPicked([]);
    setNote("");
    setSeparate(false);
    setBusy(null);
    setSaved(done === 1 ? "Saved. Keep walking." : `Saved ${done} items.`);
  }

  const pickClass = `${secondaryButtonClass} flex-1 cursor-pointer !py-3`;
  return (
    <div className="space-y-3">
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-slate-700">Room</span>
        <select value={room} onChange={(e) => setRoom(e.target.value)} className={inputClass} aria-label="Room">
          <option value="">Not set</option>
          {rooms.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
        </select>
      </label>
      <div className="flex gap-2">
        <label className={pickClass}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
            <path d="M4 8h3l1.5-2h7L17 8h3v11H4z" strokeLinejoin="round" />
            <circle cx="12" cy="13" r="3.2" />
          </svg>
          Take photo
          <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" onChange={() => add(camera.current)} />
        </label>
        <label className={pickClass}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
            <rect x="4" y="5" width="16" height="14" rx="2" />
            <path d="m4 16 4.5-4.5 4 4 3-3L20 17" strokeLinejoin="round" />
          </svg>
          Choose photos
          <input ref={library} type="file" name="library" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={() => add(library.current)} />
        </label>
      </div>
      {picked.length > 0 && (
        <>
          <div className="flex flex-wrap gap-2">
            {picked.map((p) => (
              <div key={p.url} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt="Photo ready to save" className="h-20 w-20 rounded-lg border border-slate-200 object-cover" />
                <button
                  type="button"
                  onClick={() => drop(p.url)}
                  aria-label="Remove this photo"
                  className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-slate-900 text-xs font-bold text-white"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
          {picked.length > 1 && (
            <fieldset className="flex flex-col gap-1 text-sm text-slate-700">
              <label className="flex items-center gap-2">
                <input type="radio" name="grouping" checked={!separate} onChange={() => setSeparate(false)} className="h-4 w-4" />
                These {picked.length} photos show one problem
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="grouping" checked={separate} onChange={() => setSeparate(true)} className="h-4 w-4" />
                Each photo is a separate item
              </label>
            </fieldset>
          )}
        </>
      )}
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        maxLength={2000}
        placeholder={separate && picked.length > 1 ? "Note for all of these (optional). You can describe each one later." : "What is it? (optional, you can add it later)"}
        aria-label="Description"
        className={inputClass}
      />
      <button type="button" onClick={save} disabled={!!busy} className={`${buttonClass} w-full !py-3`}>
        {busy ?? (picked.length > 1 && separate ? `Save ${picked.length} items` : "Save item")}
      </button>
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm font-medium text-emerald-700">
          {saved}
        </p>
      )}
    </div>
  );
}
