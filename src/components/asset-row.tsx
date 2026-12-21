"use client";

import Link from "next/link";
import { useState, useTransition, type ReactNode } from "react";
import { renameAsset } from "@/app/actions/assets";
import { inputClass } from "./ui";

/** One line of the Assets list, with a pencil to change the name on the spot. */
export function AssetRow({ id, name, sub, right, photo }: { photo?: string|null; id: string; name: string; sub: string; right: ReactNode }) {
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useState(name);
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  function save() {
    if (draft.trim() === shown) return setEditing(false);
    start(async () => {
      try {
        const r = await renameAsset(id, draft);
        if ("error" in r) return setError(r.error);
        setShown(r.name);
        setError(null);
        setEditing(false);
      } catch {
        setError("It didn't save. Check your signal and try again.");
      }
    });
  }

  if (editing) {
    return (
      <form
        data-asset-rename={shown}
        className="px-4 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
            maxLength={200}
            aria-label="Asset name"
            className={`${inputClass} min-w-0 flex-1 !py-1.5`}
          />
          <button type="submit" disabled={saving} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? "Saving…" : "Save"}
          </button>
          <button type="button" onClick={() => setEditing(false)} className="px-2 py-1.5 text-sm font-medium text-slate-600 hover:underline">
            Cancel
          </button>
        </div>
        {error && <p role="alert" className="mt-1 text-sm font-medium text-red-700">{error}</p>}
      </form>
    );
  }
  return (
    <div className="flex items-center gap-1 hover:bg-slate-50">
      <Link href={`/assets/${id}`} data-asset={shown} className="flex min-w-0 flex-1 items-center justify-between gap-3 py-3 pl-4 pr-1">
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/files/${photo}`} alt="" loading="lazy" className="size-12 shrink-0 rounded-xl object-cover"/>
        ) : <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-xl bg-brand-soft font-semibold text-brand">{shown.slice(0,2).toUpperCase()}</span>}
        <div className="min-w-0 flex-1">
          <p className="break-words font-semibold text-slate-900">{shown}</p>
          <p className="break-words text-sm text-slate-500 sm:truncate">{sub}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row">{right}</div>
      </Link>
      <button
        type="button"
        data-rename
        onClick={() => {
          setDraft(shown);
          setError(null);
          setEditing(true);
        }}
        aria-label={`Rename ${shown}`}
        title="Rename"
        className="mr-1 grid size-11 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-700"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M4 20h4L19 9l-4-4L4 16v4z" strokeLinejoin="round" />
          <path d="M13.5 6.5l4 4" />
        </svg>
      </button>
    </div>
  );
}
