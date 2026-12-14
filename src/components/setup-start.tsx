"use client";

import { useState } from "react";
import { startSetupWalk } from "@/app/actions/setup-walk";
import { ActionForm, Submit } from "./action-form";
import { Field, inputClass } from "./ui";

type Site = { id: string; name: string; features: string[] };

/** Building, what it has, and which sections to leave out. */
export function SetupStart({
  sites,
  features,
  sections,
}: {
  sites: Site[];
  features: { key: string; label: string }[];
  sections: { id: string; name: string }[];
}) {
  const [site, setSite] = useState(sites.length === 1 ? sites[0].id : sites.length ? "" : "new");
  const [picked, setPicked] = useState<string[]>(sites.length === 1 ? sites[0].features : []);
  const choose = (id: string) => {
    setSite(id);
    setPicked(sites.find((s) => s.id === id)?.features ?? []);
  };
  const box = "flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800";
  return (
    <ActionForm action={startSetupWalk} className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Building">
          <select name="siteId" value={site} onChange={(e) => choose(e.target.value)} className={inputClass}>
            {sites.length > 0 && <option value="">Choose…</option>}
            {sites.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
            <option value="new">＋ A new building</option>
          </select>
        </Field>
        {site === "new" && (
          <Field label="New building's name">
            <input name="newSite" maxLength={120} placeholder="e.g. Worship Center" className={inputClass} />
          </Field>
        )}
      </div>
      <fieldset>
        <legend className="text-sm font-semibold text-slate-900">What does this building have?</legend>
        <p className="mb-2 text-sm text-slate-500">Questions about anything you leave unticked are left out. You can change this during the walk.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {features.map((f) => (
            <label key={f.key} className={box}>
              <input
                type="checkbox"
                name="feature"
                value={f.key}
                checked={picked.includes(f.key)}
                onChange={(e) => setPicked(e.target.checked ? [...picked, f.key] : picked.filter((x) => x !== f.key))}
                className="h-5 w-5"
              />
              {f.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-semibold text-slate-900">Skip whole sections</legend>
        <p className="mb-2 text-sm text-slate-500">Tick any part of the checklist this building doesn&apos;t need. You can bring one back later.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {sections.map((s) => (
            <label key={s.id} className={box}>
              <input type="checkbox" name="skip" value={s.id} className="h-5 w-5" />
              Skip {s.name}
            </label>
          ))}
        </div>
      </fieldset>
      <Submit className="w-full !py-3 sm:w-auto">Start the walk</Submit>
    </ActionForm>
  );
}
