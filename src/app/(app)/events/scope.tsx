"use client";
import { useState } from "react";
import type { option } from "@/lib/event-series";
import { inputClass } from "@/components/ui";

export type Option = ReturnType<typeof option>;
export function Scope({ options, id, task = false, asana = false, hint, existing = false }: { options: Option[]; id: string; task?: boolean; asana?: boolean; hint?: string; existing?: boolean }) {
  const [mode, set] = useState(existing ? "" : "one");
  const [term, search] = useState("");
  const [picked, choose] = useState<string[]>([]);
  const [follow, setFollow] = useState(true);
  const [shared, share] = useState(false);
  const anchor = options.find(o => o.id === id);
  if (!anchor) return null;
  const series = anchor.series ? options.filter(o => o.series === anchor.series) : [];
  const ahead = series.filter(o => o.start >= anchor.start);
  const custom = mode === "pick";
  const targets = custom ? options.filter(o => picked.includes(o.id)) : (mode === "future" ? ahead : series).filter(o => o.id !== id);
  const matches = custom ? options.filter(o => o.id !== id && o.label.toLowerCase().includes(term.trim().toLowerCase())) : [];
  const visible = matches.slice(0, 100);
  return <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-sm">
    <label className="block font-medium">Apply to
      <select className={inputClass + " mt-1"} name="scope" required value={mode} onChange={e => set(e.target.value)}>
        {existing && <option disabled value="">Choose additional events</option>}
        {!existing && <option value="one">This event only</option>}
        {(series.length > 1 || (asana && !anchor.manual && !!anchor.series)) && <><option value="future">This and future dates ({ahead.length})</option>
          <option value="all">Entire series ({series.length})</option></>}
        <option value="pick">Choose dates or other events</option>
      </select>
    </label>
    {mode && mode !== "one" && <>
      {custom && <>
        <input type="search" aria-label="Find additional events" className={inputClass} placeholder="Search event, date or campus" value={term} onChange={e => search(e.target.value)} />
        <div className="flex justify-between gap-2">
          <button type="button" className="st-link" onClick={() => choose([...new Set([...picked, ...visible.map(o => o.id)])])}>Select shown ({visible.length})</button>
          <button type="button" className="st-link" onClick={() => choose([])}>Clear</button>
        </div>
        <div className="max-h-48 overflow-auto">
          {visible.map(o => <label key={o.id} className="flex items-start gap-2 border-b border-slate-200 py-2 wrap-anywhere">
            <input type="checkbox" className="mt-1" checked={picked.includes(o.id)} onChange={e => choose(e.target.checked ? [...picked, o.id] : picked.filter(v => v !== o.id))} />{o.label}
          </label>)}
          {matches.length > 100 && <p>Showing the first 100. Narrow your search for more.</p>}
        </div>
      </>}
      {targets.map(o => <input type="hidden" name="also" value={o.id} key={o.id} />)}
      <details><summary className="cursor-pointer font-semibold">Review {targets.length + 1} {targets.length ? "events" : "event"} including this one</summary>
        <div className="max-h-48 overflow-auto">{[anchor, ...targets].map(o => <p key={o.id} className="py-1 wrap-anywhere">{o.label}</p>)}</div>
      </details>
      {!anchor.manual && !custom && <label className="block"><input type="checkbox" name="follow" checked={follow} onChange={e=>setFollow(e.target.checked)} /> Include later dates synced with this series ID</label>}
      {task && <>
        <label className="block font-medium">Completion
          <select name="completion" className={inputClass + " mt-1"} value={shared ? "shared" : "independent"} onChange={e => share(e.target.value === "shared")}>
            <option value="independent">Independent · once per event</option><option value="shared">Shared · complete once for all</option>
          </select>
        </label>
        <p>{shared ? "One task and due date. Changes affect every linked event." : "Each additional date gets an open task. Due dates shift with the event. Existing links and copies stay unchanged."}</p>
      </>}
      {asana && !shared && follow && !custom && !anchor.manual && <div className="rounded-lg bg-white p-3">
        <label className="flex items-start gap-2 font-medium"><input type="checkbox" className="mt-1" name="matchRepeats" defaultChecked />
          Automatically link future Asana tasks to this series</label>
        <p className="mt-1 text-xs text-slate-600">Matches the Asana title, project (or assignee without a project), campus and due date relative to the event. Uncertain matches stay in your inbox.</p>
      </div>}
      {hint && <p>{hint}</p>}
    </>}
  </div>;
}
