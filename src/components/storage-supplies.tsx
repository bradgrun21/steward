"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { saveStorageCounts } from "@/app/actions/inventory";
import { countLabel, MAX_COUNT } from "@/lib/inventory";
import type { storageContents, StorageCountChange } from "@/lib/inventory-data";
import { Icon } from "./icon";
import { buttonClass } from "./ui";
import { useBackLayer } from "./workspace-back";

type Place = ReturnType<typeof storageContents>[number];
type Item = Place["contents"][number];
type Spot = Item["spots"][number];
const keyFor = (item: Item, row: Spot) => item.id + "/" + row.spotIndex;
const labelFor = (item: Item, row: Spot) => [item.name, row.spot].filter(Boolean).join(", ");
const action = "st-link inline-flex min-h-11 items-center gap-1.5";

export function StorageSupplies({ place, mapped, children }: { place: Place; mapped: boolean; children: ReactNode }) {
  const [all, setAll] = useState(false);
  const [saved, setSaved] = useState(false);
  const [editor, setEditor] = useState<{ items: Item[]; target?: string }>();
  const editButton = useRef<HTMLButtonElement>(null);
  const count = place.contents.length;
  const editable = place.contents.some(item => !item.restricted);

  function edit(target?: string) {
    setSaved(false);
    // Keep the original revisions and shelf positions throughout the edit.
    setEditor({ items: place.contents, target });
  }

  function finish(success: boolean) {
    setEditor(undefined);
    setSaved(success);
    requestAnimationFrame(() => {
      editButton.current?.focus({ preventScroll: true });
      editButton.current?.scrollIntoView({ block: "nearest" });
    });
  }

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  if (editor) return <CountForm storageId={place.id} {...editor} finish={finish} />;

  return <>
    <div className="flex flex-wrap items-center justify-between gap-x-2 border-b border-slate-100">
      {editable && <button type="button" className={action} ref={editButton} onClick={() => edit()}>
        <Icon name="edit" className="size-4" /> Edit counts
      </button>}
      {mapped && <Link href={"/map?type=storage&place=" + place.id} className={action}>Show on map</Link>}
    </div>
    <p role="status" className="pt-2 text-sm font-medium text-brand empty:hidden">{saved && "Counts saved."}</p>
    {!count && <p className="pt-3 text-sm text-slate-600">No items yet.</p>}
    <ul className="divide-y divide-slate-100 text-sm">
      {(all ? place.contents : place.contents.slice(0, 3)).map(item => (
        <li key={item.id} className="flex items-stretch justify-between gap-2 py-1">
          <Link href={`/inventory?storage=${place.id}&item=${item.id}`} prefetch={false}
            className="flex min-h-11 min-w-0 flex-1 items-center wrap-anywhere py-1.5 font-medium hover:text-brand hover:underline">
            {item.name}
          </Link>
          <div className="flex max-w-[43%] shrink-0 flex-col items-end justify-center">
            {item.spots.map(row => {
              const label = countLabel(row.quantity, item.unit);
              if (item.restricted) return <span key={row.spotIndex} className="py-1 text-right wrap-anywhere text-slate-600">
                {row.spot && <span className="block text-xs">{row.spot}</span>}{label}
              </span>;
              return <button type="button" key={row.spotIndex} className="flex min-h-11 max-w-full flex-col items-end justify-center gap-0.5 py-1 text-right wrap-anywhere"
                aria-label={`Edit count for ${labelFor(item, row)}, ${label}`} onClick={() => edit(keyFor(item, row))}>
                {row.spot && <span className="text-xs text-slate-600">{row.spot}</span>}
                <span className="rounded-lg bg-brand-soft px-2.5 py-1.5 font-semibold text-brand-dark tabular-nums hover:bg-emerald-100">
                  {row.quantity === null ? "Set count" : label}
                </span>
              </button>;
            })}
          </div>
        </li>
      ))}
    </ul>
    <div className="flex flex-wrap items-center justify-between gap-x-2 border-t border-slate-100">
      {count > 3 && <button type="button" aria-expanded={all} className={action} onClick={() => setAll(!all)}>
        {all ? "Show fewer" : `Show all ${count} items`}
      </button>}
      <Link href={"/inventory?storage=" + place.id} className={action}>View or add supplies</Link>
    </div>
    {children}
  </>;
}

const step = "grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-xl font-semibold text-brand disabled:opacity-40";
const validCount = (raw: string) => /^\d*$/.test(raw) && Number(raw) <= MAX_COUNT;
const parseCount = (raw: string) => raw === "" ? null : Number(raw);

function CountForm({ storageId, items, target, finish }: {
  storageId: string; items: Item[]; target?: string; finish: (saved: boolean) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = useRef<HTMLInputElement>(null);
  const invalid = Object.values(values).some(raw => !validCount(raw));
  const changes: StorageCountChange[] = items.flatMap(item => item.spots.flatMap(row => {
    const raw = values[keyFor(item, row)];
    if (raw === undefined || !validCount(raw) || parseCount(raw) === row.quantity) return [];
    return [{ itemId: item.id, revision: item.revision, spotIndex: row.spotIndex, quantity: parseCount(raw) }];
  }));
  const update = (key: string, value: string) => {
    setError("");
    setValues(previous => ({ ...previous, [key]: value }));
  };
  const rows = items.map(item => (
    <li key={item.id} className="grid min-w-0 grid-cols-1 items-center gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(18rem,45%)] sm:gap-4">
      <span className="wrap-anywhere font-medium">{item.name}</span>
      <div className="min-w-0 space-y-1.5">
        {item.spots.map(row => {
          const key = keyFor(item, row);
          const label = labelFor(item, row);
          if (item.restricted) return <p key={key} className="wrap-anywhere text-sm text-slate-600">
            {[row.spot, countLabel(row.quantity, item.unit), "View only"].filter(Boolean).join(" · ")}
          </p>;
          const raw = values[key] ?? String(row.quantity ?? "");
          const quantity = parseCount(raw);
          const valid = validCount(raw);
          const changed = quantity !== row.quantity;
          return <div key={key}>
            <div className="flex items-center justify-between gap-1.5">
              <span className="min-w-0 wrap-anywhere text-xs text-slate-600 sm:text-sm">
                {row.spot && <span className="block font-medium text-slate-800">{row.spot}</span>}
                {item.unit || (!row.spot && "On hand")}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" className={step} aria-label={"Decrease quantity for " + label}
                  disabled={!valid || !quantity} onClick={() => update(key, String(Number(raw) - 1))}>−</button>
                <input ref={target === key ? selected : undefined} aria-label={"Quantity for " + label}
                  type="text" inputMode="numeric" autoComplete="off" enterKeyHint="next" placeholder="—"
                  value={raw} aria-invalid={!valid} onFocus={e => e.currentTarget.select()}
                  onChange={e => update(key, e.target.value)}
                  onKeyDown={e => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    const inputs = Array.from(e.currentTarget.form!.querySelectorAll("input"));
                    const next = inputs[inputs.indexOf(e.currentTarget) + 1];
                    if (next) next.focus();
                    else e.currentTarget.blur();
                  }}
                  className={`h-11 w-[4.9rem] rounded-xl border text-center text-base font-semibold tabular-nums aria-invalid:border-red-600 ${changed ? "border-brand bg-emerald-50 text-brand-dark" : "border-slate-300 bg-white"}`} />
                <button type="button" className={step} aria-label={"Increase quantity for " + label}
                  disabled={!valid || quantity === MAX_COUNT} onClick={() => update(key, String(Number(raw) + 1))}>+</button>
              </div>
            </div>
            {!valid && <p role="alert" className="mt-1 text-xs text-red-700">Use a whole number from 0 to 999,999.</p>}
          </div>;
        })}
      </div>
    </li>
  ));
  const dirty = invalid || changes.length > 0;

  useLayoutEffect(() => {
    const input = selected.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.select();
    input.scrollIntoView({ block: "center" });
  }, []);

  useBackLayer(true, () => {
    if (!busy && (!dirty || window.confirm("Discard unsaved counts?"))) finish(false);
  });
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save() {
    if (busy || invalid || !changes.length) return;
    setBusy(true);
    setError("");
    try {
      const result = await saveStorageCounts(storageId, changes);
      if (result.ok) finish(true);
      else setError(result.error);
    } catch {
      setError("Couldn’t confirm the save. Refresh to check the counts before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={e => { e.preventDefault(); void save(); }}>
    <fieldset disabled={busy} className="min-w-0">
      <div className="sticky top-[3.75rem] z-10 border-b border-slate-200 bg-white py-2 lg:top-[4.25rem]">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <button type="button" className={action} onClick={() => finish(false)}>Cancel</button>
          <button type="submit" className={buttonClass + " px-3!"} disabled={invalid || !changes.length}>
            {busy ? "Saving…" : "Save counts"}
            {!busy && changes.length > 0 && <span className="rounded-md bg-white/20 px-1.5 tabular-nums">{changes.length}</span>}
          </button>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-red-800">{error}</p>}
      </div>
      <p className="pt-3 text-xs text-slate-600">Use 0 for empty. Leave blank if uncounted.</p>
      <ul className="divide-y divide-slate-100">{rows}</ul>
    </fieldset>
  </form>;
}
