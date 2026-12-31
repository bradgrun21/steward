"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { updateDraft, type BillRow } from "@/app/actions/invoice-upload";
import { draftFields } from "@/lib/bill-decisions";
import type { ReviewLine } from "./invoice-review";

type Saved = { revision: number; duplicate: string | null; matches?: BillRow["matches"] };
type Edit = { row: ReviewLine; version: number; running?: Promise<void>; timer?: ReturnType<typeof setTimeout> };

// One writer per draft. A later edit waits for the revision returned by the previous write.
export function useInvoiceEdits(ack: (line: ReviewLine, saved: Saved) => void) {
  const edits = useRef(new Map<string, Edit>());
  // A second selection can arrive after a successful response but before React
  // paints the new revision. Only advance on this tab's own confirmed writes.
  const confirmed = useRef(new Map<string, number>());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const send = useCallback(
    (item: Edit) => {
      clearTimeout(item.timer);
      if (item.running) return item.running;
      const run = async () => {
        const id = item.row.draftId;
        try {
          while (edits.current.get(id) === item) {
            const current = item.row;
            const result = await updateDraft(id, draftFields(current) as BillRow, item.version);
            if ("error" in result) {
              setError(result.error ?? "Save failed.");
              if (result.conflict) setConflict(true);
              return;
            }
            item.version = result.revision;
            confirmed.current.set(id, result.revision);
            ack(current, result);
            if (item.row === current) edits.current.delete(id);
          }
          if (!edits.current.size) {
            setError("");
            setConflict(false);
            setSavedAt(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" }));
          }
        } catch {
          setError("Changes not confirmed. Check your connection and retry.");
        } finally {
          item.running = undefined;
          setSaving(edits.current.size > 0);
        }
      };
      item.running = run();
      return item.running;
    },
    [ack],
  );
  const flush = useCallback(async () => {
    await Promise.all([...edits.current.values()].map(send));
    return !edits.current.size;
  }, [send]);
  function queueEdit(row: ReviewLine, immediate: boolean) {
    const version = Math.max(row.revision, confirmed.current.get(row.draftId) ?? 0);
    const item: Edit = edits.current.get(row.draftId) ?? { row, version };
    edits.current.set(row.draftId, item);
    item.row = row;
    setSaving(true);
    clearTimeout(item.timer);
    if (immediate) void send(item);
    else item.timer = setTimeout(() => void send(item), 400);
  }
  useEffect(() => {
    const paused = () => {
      if (document.hidden) void flush();
    };
    const follow = async (event: MouseEvent) => {
      if (
        !edits.current.size ||
        !(event.target instanceof Element) ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const a = event.target.closest("a[href]");
      if (!(a instanceof HTMLAnchorElement) || a.target === "_blank" || a.download) return;
      event.preventDefault();
      event.stopPropagation();
      if ((await flush()) && a.isConnected) a.click();
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (edits.current.size) {
        void flush();
        event.preventDefault();
      }
    };
    window.addEventListener("click", follow, true);
    window.addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", paused);
    return () => {
      window.removeEventListener("click", follow, true);
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("visibilitychange", paused);
      void flush();
    };
  }, [flush]);
  function reloadSaved() {
    if (!window.confirm("Reload saved drafts? Any unsaved changes in this tab will be lost.")) return;
    for (const item of edits.current.values()) clearTimeout(item.timer);
    edits.current.clear();
    window.location.reload();
  }
  return { queueEdit, saving, error, conflict, savedAt, flush, reloadSaved };
}
