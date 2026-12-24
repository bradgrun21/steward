"use client";

import { useState, useId } from "react";
import type { LocationOption } from "@/lib/queries";
import { inputClass } from "./ui";

export function WorkLocations({
  locations,
  initial = "",
  recurring = false,
  editing = false,
}: {
  locations: LocationOption[];
  initial?: string;
  recurring?: boolean;
  editing?: boolean;
}) {
  const [selected, setSelected] = useState<string[]>(initial ? [initial] : []);
  const [open, setOpen] = useState(false);
  const [query, search] = useState("");
  const panel = useId();
  const ids = selected.includes(initial)
    ? [initial, ...selected.filter((id) => id !== initial)]
    : selected;
  const matches = locations.filter((l) =>
    l.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const label = (id: string) =>
    locations.find((l) => l.id === id)?.label ?? "Unavailable location";
  const count = ids.length;
  const noun = recurring ? "recurring task" : "work order";
  const close = () => {
    setOpen(false);
    search("");
  };
  return (
    <div className="min-w-0 text-sm">
      <label
        className="mb-1 block font-medium text-slate-700"
        htmlFor={panel + "-toggle"}
      >
        Locations
      </label>
      {ids.map((id) => (
        <input key={id} type="hidden" name="locationId" value={id} />
      ))}
      <button
        type="button"
        id={panel + "-toggle"}
        className={
          inputClass + " flex items-center justify-between gap-2 text-left"
        }
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="truncate">
          {count > 1
            ? count + " locations selected"
            : count
              ? label(ids[0])
              : "Choose one or more locations"}
        </span>
        <span className="shrink-0 text-sm text-teal-800">
          {open ? "Done" : count ? "Add / edit" : "⌄"}
        </span>
      </button>
      <div
        id={panel}
        hidden={!open}
        className="mt-2 rounded-xl border border-slate-200 bg-white p-2"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
        }}
      >
        <input
          type="search"
          aria-label="Search locations"
          placeholder="Search buildings or rooms"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          className={inputClass}
        />
        <div
          className="mt-1 max-h-60 divide-y divide-slate-100 overflow-y-auto"
          key={query}
        >
          {matches.map((l) => (
            <label
              key={l.id}
              className={
                "flex cursor-pointer items-center gap-3 rounded-lg px-2 py-3 " +
                (ids.includes(l.id) ? "bg-teal-50" : "")
              }
            >
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-teal-700"
                checked={ids.includes(l.id)}
                onChange={() =>
                  setSelected((prev) =>
                    prev.includes(l.id)
                      ? prev.filter((id) => id !== l.id)
                      : [...prev, l.id],
                  )
                }
              />
              {l.label}
            </label>
          ))}
          {!matches.length && <p className="p-3">No matching locations.</p>}
        </div>
        <div className="flex items-center justify-between border-t border-slate-100 pt-2">
          <button
            type="button"
            className="st-link p-2"
            onClick={() => setSelected([])}
          >
            Clear
          </button>
          <button
            type="button"
            className="rounded-lg bg-brand px-4 py-2 font-medium text-white"
            onClick={close}
          >
            Done · {count} selected
          </button>
        </div>
      </div>
      {count > 1 && (
        <div className="mt-2 space-y-1 text-slate-600" aria-live="polite">
          <p>{ids.map(label).join(" · ")}</p>
          <p className="font-medium text-slate-900">
            {editing
              ? `Updates ${label(ids[0])} and creates ${count - 1} new ${noun}${count === 2 ? "" : "s"}.`
              : `Creates ${count} separate ${noun}s.`}
          </p>
          <p>
            Leave equipment{recurring ? "" : " and map pins"} blank for multiple
            locations.
          </p>
        </div>
      )}
    </div>
  );
}
