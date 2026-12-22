"use client";

import { GroupLabel } from "./nested-list";
import { useState } from "react";

export type RoomChoice = { id: string; label: string; building: string };

const field = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";
const link = "font-medium text-brand hover:underline disabled:text-slate-400 disabled:no-underline";

/** Which rooms a bill line was for (carpet cleaning in five rooms, say). Narrow by building or a search, then tick. */
export function RoomPicker({ rooms, value, onChange }: { rooms: RoomChoice[]; value: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [building, setBuilding] = useState("");
  const picked = new Set(value);
  const buildings = [...new Set(rooms.map((r) => r.building))].filter(Boolean).sort();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rooms.filter((r) => (!building || r.building === building) && words.every((w) => r.label.toLowerCase().includes(w)));
  const allShown = shown.length > 0 && shown.every((r) => picked.has(r.id));
  const names = rooms.filter((r) => picked.has(r.id)).map((r) => r.label.split(" › ").pop()!);
  const summary = names.length === 0 ? "No particular room" : names.length <= 2 ? names.join(", ") : `${names.length} rooms`;
  const filtered = !!(q || building);
  return (
    <div data-room-picker className="text-sm">
      <button type="button" data-open-rooms aria-expanded={open} onClick={() => setOpen(!open)} className="st-toggle st-compact-toggle rounded-xl border border-slate-200 bg-white">
        <GroupLabel compact icon="buildings" title="Rooms" summary={summary} count={names.length || undefined} />
      </button>
      {open && (
        <div className="mt-2 rounded-lg border border-slate-300 bg-white p-2.5">
          <div className="grid gap-2 sm:grid-cols-2">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rooms" aria-label="Search rooms" className={field} />
            <select value={building} onChange={(e) => setBuilding(e.target.value)} aria-label="Building" className={field}>
              <option value="">All buildings</option>
              {buildings.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              data-all-rooms
              disabled={!shown.length}
              onClick={() => onChange(allShown ? value.filter((id) => !shown.some((r) => r.id === id)) : [...new Set([...value, ...shown.map((r) => r.id)])])}
              className={link}
            >
              {allShown ? "Untick" : "Tick"} {filtered ? `these ${shown.length}` : `all ${shown.length}`}
            </button>
            <button type="button" disabled={!value.length} onClick={() => onChange([])} className={link}>
              Clear all
            </button>
            <span className="ml-auto text-slate-600">{value.length} ticked</span>
          </div>
          <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
            {shown.map((r) => (
              <li key={r.id}>
                <label className="flex cursor-pointer items-center gap-2 px-2 py-1.5 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    data-room-tick={r.label}
                    checked={picked.has(r.id)}
                    onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((id) => id !== r.id))}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span className="min-w-0 text-slate-900">{r.label}</span>
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="px-2 py-3 text-center text-slate-500">No rooms match.</li>}
          </ul>
          <p className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500">
            {value.length > 1 ? "The cost is shared evenly between the rooms." : <span />}
            <button type="button" onClick={() => setOpen(false)} className={`${link} text-sm`}>
              Done
            </button>
          </p>
        </div>
      )}
    </div>
  );
}
