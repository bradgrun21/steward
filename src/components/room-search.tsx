"use client";

import { useState } from "react";
import { inputClass } from "./ui";

type Place = { id: string; label: string };

/** Type to find a room. Posts the chosen room's id as `room` with the form it sits in. */
export function RoomSearch({ places, label }: { places: Place[]; label: string }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<Place | null>(null);
  const [open, setOpen] = useState(false);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (words.length ? places.filter((p) => words.every((w) => p.label.toLowerCase().includes(w))) : places).slice(0, 30);
  const choose = (p: Place) => {
    setPicked(p);
    setText(p.label);
    setOpen(false);
  };
  return (
    <div className="relative min-w-0 flex-1" data-room-search>
      <input type="hidden" name="room" value={picked?.id ?? ""} />
      <input
        type="search"
        role="combobox"
        aria-expanded={open}
        aria-controls="room-search-list"
        aria-label={label}
        autoComplete="off"
        placeholder="Add a room: type to search…"
        value={text}
        className={inputClass}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setText(e.target.value);
          setPicked(null);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          // Enter picks the top match instead of sending an empty form
          if (e.key === "Enter" && !picked && found.length) {
            e.preventDefault();
            choose(found[0]);
          }
        }}
      />
      {open && !picked && (
        <ul id="room-search-list" role="listbox" className="absolute left-0 right-0 z-30 mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {found.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">No room matches “{text}”.</li>}
          {found.map((p) => (
            <li key={p.id} role="option" aria-selected={false}>
              <button type="button" className="block w-full px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(p)}>
                {p.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
