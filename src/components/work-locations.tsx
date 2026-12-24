"use client";

import { useState } from "react";
import type { LocationOption } from "@/lib/queries";
import { LocationOptions } from "./location-options";
import { Field, inputClass } from "./ui";

export function WorkLocations({
  locations,
  initial = "",
  recurring = false,
}: {
  locations: LocationOption[];
  initial?: string;
  recurring?: boolean;
}) {
  const [ids, setIds] = useState<string[]>(initial ? [initial] : []);
  const [multiple, setMultiple] = useState(false);
  const [query, search] = useState("");
  const matches = locations.filter((l) =>
    l.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  if (!multiple)
    return (
      <div>
        <Field label="Location">
          <select
            name="locationId"
            className={inputClass}
            value={ids[0] ?? ""}
            onChange={(e) => setIds(e.target.value ? [e.target.value] : [])}
          >
            <option value="">Not set</option>
            <LocationOptions locations={locations} />
          </select>
        </Field>
        {locations.length > 1 && (
          <button
            type="button"
            className="st-link py-2 text-sm"
            onClick={() => setMultiple(true)}
          >
            + Add locations
          </button>
        )}
      </div>
    );
  return (
    <fieldset className="min-w-0 space-y-2 sm:col-span-2">
      <legend className="text-sm font-medium">
        Locations · {ids.length} selected
      </legend>
      <input type="hidden" name="multipleLocations" value="yes" />
      {ids.map((id) => (
        <input key={id} type="hidden" name="locationId" value={id} />
      ))}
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
      <div className="max-h-60 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
        {matches.map((l) => (
          <label
            key={l.id}
            className={
              "flex cursor-pointer items-center gap-3 px-3 py-3 text-sm " +
              (ids.includes(l.id) ? "bg-teal-50" : "")
            }
          >
            <input
              type="checkbox"
              className="h-5 w-5 shrink-0 accent-teal-700"
              checked={ids.includes(l.id)}
              onChange={() =>
                setIds((prev) =>
                  prev.includes(l.id)
                    ? prev.filter((id) => id !== l.id)
                    : [...prev, l.id],
                )
              }
            />
            {l.label}
          </label>
        ))}
        {!matches.length && (
          <p className="p-3 text-sm">No matching locations.</p>
        )}
      </div>
      <p className="text-sm text-slate-600" aria-live="polite">
        {ids.length
          ? locations
              .filter((l) => ids.includes(l.id))
              .map((l) => l.label)
              .join(" · ")
          : "Choose at least one location."}
      </p>
      {ids.length > 1 && (
        <p className="text-sm font-medium">
          Creates {ids.length} separate{" "}
          {recurring ? "recurring tasks" : "work orders"}. Leave equipment
          {recurring ? "" : " and map pins"} blank.
        </p>
      )}
      <button
        type="button"
        className="st-link py-1 text-sm"
        onClick={() => {
          setIds(ids.slice(0, 1));
          setMultiple(false);
          search("");
        }}
      >
        Use one location{ids.length > 1 ? " (keep first)" : ""}
      </button>
    </fieldset>
  );
}
