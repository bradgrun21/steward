"use client";

import { type FormEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { addFocus } from "@/app/actions/focus";
import type { MapChoice } from "@/lib/maps";
import { Icon } from "./icon";
import { PhotoInput } from "./photo-input";
import { PinPicker } from "./pin-picker";
import { buttonClass, inputClass, secondaryButtonClass } from "./ui";

type Props = {
  id: string;
  number: number;
  title: string;
  total: number;
  remaining: number;
  maps: MapChoice[];
  hint: string;
  context?: string;
  children: ReactNode;
};

export function WorkOrderFocus({ id, number, title, total, remaining, maps, hint, context, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const note = useRef<HTMLTextAreaElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const heading = useId();
  const [mode, setMode] = useState<"add" | "list" | null>(null);
  const [saving, setSaving] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!mode || !el) return;
    if (!el.open) el.showModal();
    el.scrollTop = 0;
    if (mode === "add") note.current?.focus({ preventScroll: true });
  }, [mode]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2400);
    return () => window.clearTimeout(timer);
  }, [saved]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || preparing) return;
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const result = await addFocus("workOrder", id, undefined, data);
      if (!result?.ok) {
        setError(result?.error || "Couldn’t save this item.");
        return;
      }
      dialog.current?.close();
      setSaved(true);
    } catch {
      setError("Couldn’t confirm the save. Check the list before trying again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div data-focus-actions className="flex max-w-full flex-wrap items-center gap-2">
      <button ref={addButton} type="button" aria-haspopup="dialog" className={buttonClass + " px-3! gap-1.5!"}
        onClick={() => { setSaved(false); setMode("add"); }}>
        <Icon name="plus" className="size-4" /> Add focus item
      </button>
      {total > 0 && (
        <button type="button" aria-haspopup="dialog" className={secondaryButtonClass + " px-2.5! gap-1.5!"}
          onClick={() => { setSaved(false); setMode("list"); }}>
          Focus items
          <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-xs font-semibold tabular-nums text-brand-dark">
            {remaining || <Icon name="check" className="size-4" />}
            <span className="sr-only">{remaining ? " open" : "All done"}</span>
          </span>
        </button>
      )}
      <span role="status" className="sr-only">{saved && "Focus item added"}</span>
      {saved && <span aria-hidden className="pointer-events-none fixed inset-x-0 top-20 z-50 mx-auto flex w-fit items-center gap-2 rounded-full bg-brand-dark px-4 py-2 text-sm font-semibold text-white shadow-lg">
        <Icon name="check" className="size-4" /> Focus item added
      </span>}
      <dialog ref={dialog} className="st-dialog" aria-labelledby={heading}
        onCancel={e => { if (saving) e.preventDefault(); }}
        onClose={() => {
          setMode(null);
          setPreparing(false);
          setError("");
          if (!total) addButton.current?.focus({ preventScroll: true });
        }}
        onClick={e => { if (e.target === e.currentTarget && mode === "list") dialog.current?.close(); }}>
        {mode && <div>
          <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-100 bg-white px-4 py-2.5 sm:px-5">
            <div className="min-w-0">
              <h2 id={heading} className="text-xl font-semibold tracking-tight">{mode === "add" ? "Add focus item" : "Focus items"}</h2>
              <p className="truncate text-sm text-slate-600">#{number} · {title}</p>
            </div>
            <button type="button" aria-label="Close" disabled={saving} className="grid size-11 shrink-0 place-items-center rounded-full bg-slate-50 text-slate-600"
              onClick={() => dialog.current?.close()}><Icon name="close" /></button>
          </div>
          {mode === "add" ? (
            <form onSubmit={save}>
              <fieldset disabled={saving} className="min-w-0 space-y-3 p-4 sm:p-5">
                <textarea name="note" ref={note} aria-label="Focus item" rows={3} maxLength={1000}
                  className={inputClass} placeholder="What needs attention?" />
                <PhotoInput name="photos" onPreparingChange={setPreparing} />
                <PinPicker maps={maps} />
                <p className="text-sm text-slate-600">{hint} {context}</p>
              </fieldset>
              <div className="sticky bottom-0 border-t border-slate-100 bg-white p-4 sm:px-5">
                {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
                <div className="flex items-center gap-3">
                  <button type="button" className="min-h-11 px-3 text-sm font-medium text-slate-600" disabled={saving}
                    onClick={() => dialog.current?.close()}>Cancel</button>
                  <button type="submit" className={buttonClass + " flex-1"} disabled={saving || preparing}>
                    {saving ? "Saving…" : preparing ? "Preparing photos…" : "Save focus item"}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium text-slate-600">{total ? `${total - remaining} of ${total} done` : "No focus items"}</span>
                <button type="button" className="st-link inline-flex min-h-11 items-center gap-1" onClick={() => setMode("add")}>
                  <Icon name="plus" className="size-4" /> Add focus item
                </button>
              </div>
              {children}
              <p className="mt-3 text-sm text-slate-600">{hint}</p>
            </div>
          )}
        </div>}
      </dialog>
    </div>
  );
}
