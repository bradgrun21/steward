"use client";
import { Scope, type Option } from "../scope";
import { useState } from "react";
import { inputClass } from "@/components/ui";

export function Picker({ options, initial, task }: { task?: boolean; options: Option[]; initial: string }) {
  const [term, setTerm] = useState("");
  const [selected, choose] = useState(initial);
  const [limit, show] = useState(12);
  const [now] = useState(() => Date.now());
  const terms = term.trim().toLowerCase().split(/\s+/);
  const matches = options.filter((o) => terms.every((t) => o.label.toLowerCase().includes(t)));
  const sorted = [...matches.filter((o) => o.start >= now), ...matches.filter((o) => o.start < now).reverse()];
  const chosen = options.find((o) => o.id === selected);
  return (
    <div className="space-y-2">
      <label className="block text-sm font-semibold">
        Find event
        <input
          type="search"
          className={inputClass + " mt-1"}
          placeholder="Event, date or campus"
          value={term}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (sorted.length === 1) choose(sorted[0].id);
            }
          }}
          onChange={(e) => {
            setTerm(e.target.value);
            choose("");
            show(12);
          }}
        />
      </label>
      {chosen ? (
        <div className="rounded-xl bg-teal-50 p-3 text-sm">
          <b>Selected event</b>
          <p className="wrap-anywhere">{chosen.label}</p>
          <button type="button" className="st-link mt-2" onClick={() => choose("")}>
            Change event
          </button>
        </div>
      ) : (
        <>
          <p className="text-xs text-slate-600" role="status">
            {matches.length
              ? matches.length + " matches · Upcoming first"
              : "No matching events. Try another date or campus."}
          </p>
          <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200">
            {sorted.slice(0, limit).map((o) => (
              <button
                type="button"
                key={o.id}
                onClick={() => {
                  choose(o.id);
                  setTerm("");
                }}
                className="block w-full border-b border-slate-100 p-3 text-left text-sm hover:bg-teal-50 wrap-anywhere"
              >
                <b>{o.title}</b>
                <span className="block text-xs text-slate-600">{o.label.slice(o.title.length + 3)}</span>
              </button>
            ))}
            {matches.length > limit && (
              <button type="button" className="st-link p-3" onClick={() => show(limit + 24)}>
                Show more dates
              </button>
            )}
          </div>
        </>
      )}
      <input type="hidden" name="event" value={selected} />
      <Scope
        key={selected}
        id={selected}
        options={options}
        task={task}
        asana={task}
        hint={
          task
            ? "Each linked date uses its own Asana task. New notes and comments stay private."
            : "The edited note will appear on every selected date."
        }
      />
    </div>
  );
}
