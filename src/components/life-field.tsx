"use client";

import { useState } from "react";
import { typicalLife } from "@/lib/typical-life";
import { inputClass } from "./ui";

/** Expected life, with a button that fills in a typical figure for this kind of equipment. */
export function LifeField({ value }: { value: number | null }) {
  const [years, setYears] = useState(value?.toString() ?? "");
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="block">
      <label htmlFor="expectedLifeYears" className="mb-1 block text-sm font-medium text-slate-700">
        Expected life (years)
      </label>
      <div className="flex gap-2">
        <input id="expectedLifeYears" name="expectedLifeYears" type="number" min={0} max={200} value={years} onChange={(e) => setYears(e.target.value)} className={inputClass} />
        <button
          type="button"
          data-suggest-life
          onClick={(e) => {
            const form = e.currentTarget.form;
            const read = (n: string) => (form?.elements.namedItem(n) as HTMLInputElement | null)?.value ?? "";
            const guess = typicalLife({ name: read("name"), category: read("category"), notes: read("notes") });
            if (!guess) return setNote("Nothing to go on yet. Enter the name or pick a category first.");
            setYears(String(guess.years));
            setNote(`${guess.years} years is ${guess.basis}. Adjust it if you know better.`);
          }}
          className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
        >
          Suggest
        </button>
      </div>
      {note && (
        <span role="status" className="mt-1 block text-xs text-slate-600">
          {note}
        </span>
      )}
    </div>
  );
}
