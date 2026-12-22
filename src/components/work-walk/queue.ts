"use client";

import { useEffect, useRef, useState } from "react";
import { saveWalkFinding, updateWalkDraft } from "@/app/actions/walkthroughs";
import type { WalkOrderDraft } from "@/lib/walk-batch";

export type Draft = Omit<WalkOrderDraft, "assignedToId"> & { assignedToId: string | null };
export type Capture = { photos: File[]; note: string; locationId: string; ai: boolean };
type Upload = Capture & { id: string };
export type Progress = {
  id: string;
  stage: "saving" | "reading" | "saved" | "failed";
  hint: string;
  flags?: string[];
  retry?: Upload;
};

async function suggest(walkthroughId: string, raw: Upload, signal: AbortSignal) {
  const fd = new FormData();
  fd.set("walkthroughId", walkthroughId);
  fd.set("locationId", raw.locationId);
  fd.set("note", raw.note);
  if (raw.photos[0]) fd.set("photo", raw.photos[0]);
  const res = await fetch("/api/walkthroughs/draft", {
    method: "POST", body: fd, signal, headers: { "X-Steward-Draft": "1" },
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.draft?.title) throw new Error(json?.error || "AI unavailable.");
  return json as {draft: Omit<Draft, "id">; flags?: string[]};
}

// Save the original first. Model latency never blocks the next photo. The same
// id is reused after an interrupted upload, even if the response was lost.
export function useFindingQueue(walkthroughId: string) {
  const [list, setList] = useState<Progress[]>([]);
  const active = useRef(new Set<string>());
  const workers = useRef(new Set<AbortController>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const pool = workers.current;
    return () => {
      alive.current = false;
      for (const worker of pool) worker.abort();
    };
  }, []);

  function mark(p: Progress) {
    if (alive.current) setList(old => [p, ...old.filter(row => row.id !== p.id)]);
  }

  async function send(raw: Upload) {
    const {id, locationId, note, photos, ai} = raw;
    if (active.current.has(id)) return;
    active.current.add(id);
    const label = note.slice(0, 60) || "Photo finding";
    mark({id, stage:"saving", hint:label});
    try {
      const fd = new FormData();
      fd.set("id", id);
      fd.set("note", note);
      fd.set("locationId", locationId);
      fd.set("priority", "normal");
      if (ai) fd.set("draftRequested", "1");
      photos.forEach(file => fd.append("photos", file));
      const saved = await saveWalkFinding(walkthroughId, fd).catch(() => null);
      if (!saved?.ok) {
        mark({id, stage:"failed", hint: label + " — " + (saved?.error || "Upload unconfirmed."), retry:raw});
        return;
      }
      if (!ai || !alive.current) {
        mark({id, stage:"saved", hint:"Saved for manual review."});
        return;
      }
      mark({id, stage:"reading", hint:label});
      const controller = new AbortController();
      workers.current.add(controller);
      const timer = window.setTimeout(() => controller.abort(), 22000);
      try {
        const {draft,flags} = await suggest(walkthroughId, raw, controller.signal);
        if (!alive.current) return;
        const result = await updateWalkDraft(walkthroughId, {
          ...draft, id, draftFlags: flags, locationId: locationId || draft.locationId || null,
        }).catch(() => null);
        if (!result?.ok) throw new Error(result?.error || "Draft update unconfirmed.");
        mark({id, stage:"saved", hint:draft.title, flags});
      } catch (e) {
        const reason = controller.signal.aborted ? "AI timed out." :
          e instanceof Error && !(e instanceof TypeError) ? e.message : "AI unavailable.";
        mark({id, stage:"saved", hint:"Saved. Check details in Review.", flags:[reason + " Check this finding manually."]});
      } finally {
        window.clearTimeout(timer);
        workers.current.delete(controller);
      }
    } finally {
      active.current.delete(id);
    }
  }

  function add(capture: Capture, separate: boolean) {
    const groups = separate && capture.photos.length > 1 ? capture.photos.map(f => [f]) : [capture.photos];
    for (const photos of groups) void send({...capture, photos, id: crypto.randomUUID()});
  }
  return {list, add, send, dismiss:(id:string) => setList(old => old.filter(r => r.id !== id))};
}
