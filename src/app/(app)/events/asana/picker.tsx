"use client";
import { useState } from "react";
import { inputClass } from "@/components/ui";

export function Picker({ options, initial }: { options: { id: string; label: string }[]; initial: string }) {
  const [term, setTerm] = useState("");
  const [selected, choose] = useState(initial);
  const matches = options.filter(o => o.label.toLowerCase().includes(term.trim().toLowerCase()));
  return <>
    <input type="search" className={inputClass} placeholder="Search by event, date or campus" aria-label="Find event"
      value={term} onChange={e => { setTerm(e.target.value); choose(""); }} />
    <select name="event" aria-label="Event" className={inputClass} required value={selected} onChange={e => choose(e.target.value)}>
      <option value="">{matches.length ? "Choose an event" : "No matches"}</option>
      {matches.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  </>;
}
