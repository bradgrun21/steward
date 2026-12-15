"use client";

import { useState } from "react";

export type Unit = { id: string; name: string; type?: string; building?: string; place?: string };

const field = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";
const link = "font-medium text-brand hover:underline disabled:text-slate-400 disabled:no-underline";

/**
 * Which units a bill line is for. Narrow the list by building, type or a
 * search, then tick them one at a time or all at once.
 */
export function UnitPicker({ units, value, onChange, hint }: { units: Unit[]; value: string[]; onChange: (ids: string[]) => void; hint?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [building, setBuilding] = useState("");
  const [type, setType] = useState("");
  const picked = new Set(value);
  const buildings = [...new Set(units.map((u) => u.building ?? ""))].filter(Boolean).sort();
  const types = [...new Set(units.map((u) => u.type ?? ""))].filter(Boolean).sort();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = units.filter(
    (u) => (!building || u.building === building) && (!type || u.type === type) && words.every((w) => `${u.name} ${u.place ?? ""} ${u.type ?? ""}`.toLowerCase().includes(w)),
  );
  const allShown = shown.length > 0 && shown.every((u) => picked.has(u.id));
  const names = units.filter((u) => picked.has(u.id)).map((u) => u.name);
  const summary = names.length === 0 ? "No particular unit" : names.length <= 2 ? names.join(", ") : `${names.length} units`;
  const filtered = !!(q || building || type);

  return (
    <div data-unit-picker className="text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" data-open-units aria-expanded={open} onClick={() => setOpen(!open)} className={`${field} max-w-full truncate text-left font-medium ${names.length ? "border-sky-300 bg-sky-50 text-sky-950" : "text-slate-700"}`}>
          For: {summary} <span aria-hidden>{open ? "▴" : "▾"}</span>
        </button>
        {names.length > 1 && <span className="text-xs text-slate-600">The cost is split evenly between them.</span>}
        {hint && names.length === 0 && <span className="text-xs text-amber-800">{hint}</span>}
      </div>
      {open && (
        <div className="mt-2 rounded-lg border border-slate-300 bg-white p-2.5">
          <div className="grid gap-2 sm:grid-cols-3">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search units" aria-label="Search units" className={field} />
            <select value={building} onChange={(e) => setBuilding(e.target.value)} aria-label="Building" className={field}>
              <option value="">All buildings</option>
              {buildings.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
            <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type" className={field}>
              <option value="">All types</option>
              {types.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              data-all
              disabled={!shown.length}
              onClick={() => onChange(allShown ? value.filter((id) => !shown.some((u) => u.id === id)) : [...new Set([...value, ...shown.map((u) => u.id)])])}
              className={link}
            >
              {allShown ? "Untick" : "Tick"} {filtered ? `these ${shown.length}` : `all ${shown.length}`}
            </button>
            <button type="button" data-none disabled={!value.length} onClick={() => onChange([])} className={link}>
              Clear all
            </button>
            <span className="ml-auto text-slate-600" data-count>
              {value.length} ticked
            </span>
          </div>
          <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
            {shown.map((u) => (
              <li key={u.id}>
                <label className="flex cursor-pointer items-start gap-2 px-2 py-1.5 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    data-unit={u.name}
                    checked={picked.has(u.id)}
                    onChange={(e) => onChange(e.target.checked ? [...value, u.id] : value.filter((id) => id !== u.id))}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300"
                  />
                  <span className="min-w-0">
                    <span className="block text-slate-900">{u.name}</span>
                    <span className="block text-xs text-slate-500">{[u.type, u.place || u.building].filter(Boolean).join(" · ")}</span>
                  </span>
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="px-2 py-3 text-center text-slate-500">No units match.</li>}
          </ul>
          <div className="mt-2 text-right">
            <button type="button" onClick={() => setOpen(false)} className={link}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
