"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { renameAsset } from "@/app/actions/assets";
import { inputClass } from "./ui";
import { Icon, type IconName } from "./icon";

export function categoryIcon(category: string): IconName {
  if (/hvac|air cond|cooling|refrigerat/i.test(category)) return "hvac";
  if (/plumbing|water|shutoff/i.test(category)) return "water";
  if (/audio|video/i.test(category)) return "mic";
  if (/electrical|lighting|generator/i.test(category)) return "power";
  if (/fire|safety|security/i.test(category)) return "safety";
  if (/ground|landscap/i.test(category)) return "grounds";
  if (/roof/i.test(category)) return "home";
  return "equipment";
}

type Equipment = {
  id: string; name: string; category: string; location: string;
  photo: string | null; code: string; description: string; retired: boolean; renaming: boolean; nested?: boolean;
  renameAction?: typeof renameAsset;
};

export function AssetRow({ id, name, category, location, photo, code, description, retired, renaming, nested, renameAction = renameAsset }: Equipment) {
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useState(name);
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  function save() {
    if (draft.trim() === shown) return setEditing(false);
    start(async () => {
      try {
        const r = await renameAction(id, draft);
        if ("error" in r) return setError(r.error);
        setShown(r.name);
        setError(null);
        setEditing(false);
      } catch {
        setError("It didn't save. Check your signal and try again.");
      }
    });
  }

  if (renaming && editing) {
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
    <div className="eq-unit flex items-center hover:bg-slate-50">
      <Link href={`/assets/${id}`} data-equipment={shown}
        className={"flex min-w-0 flex-1 items-center gap-3 sm:gap-4 sm:px-5 " + (nested ? "px-4 py-3" : "p-3.5")}>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/files/${photo}`} alt="" loading="lazy" className="size-11 shrink-0 rounded-xl object-cover sm:size-12" />
        ) : nested ? null : (
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand sm:size-12">
            <Icon name={categoryIcon(category)} className="size-6" />
          </span>
        )}
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className="block font-semibold leading-snug tracking-tight text-slate-900">
            {shown}
            {retired && <span className="ml-2 inline-block rounded-md bg-slate-100 px-1.5 py-0.5 align-middle text-xs font-medium text-slate-600">Retired</span>}
          </span>
          {location && <span className="mt-1 block text-sm leading-snug text-slate-700">{location}</span>}
          <span className="mt-1 block text-xs leading-snug text-slate-500">
            {description && <>{description} · </>}<span className="tracking-wide">{code}</span>
          </span>
        </span>
        {!renaming && <Icon name="down" className="size-4 -rotate-90 text-slate-400" />}
      </Link>
      {renaming && (
        <button type="button" data-rename aria-label={`Rename ${shown}`}
          onClick={() => { setDraft(shown); setError(null); setEditing(true); }}
          className="mr-2 rounded-lg px-3 py-3 text-sm font-semibold text-brand hover:bg-brand-soft">
          Rename
        </button>
      )}
    </div>
  );
}
