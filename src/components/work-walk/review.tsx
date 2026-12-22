"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createWalkOrders } from "@/app/actions/walkthroughs";
import type { WalkOrderDraft } from "@/lib/walk-batch";
import { PRIORITIES, PRIORITY_LABEL } from "@/lib/constants";
import type { MapChoice } from "@/lib/maps";
import { PinPicker } from "../pin-picker";
import { Card, Field, inputClass, buttonClass, secondaryButtonClass } from "../ui";
import type { Draft, Progress } from "./queue";

export type Finding = {
  position: number;
  flags: string[];
  photos: string[];
  draft: Draft;
  duplicate: {id:string; number:number; title:string} | null;
};

export type ReviewProps = {
  walkthroughId: string;
  rooms: {id:string;label:string}[];
  team: {id:string;name:string}[];
  maps: MapChoice[];
  trades: string[];
  items: Finding[];
};

export function WorkReview({walkthroughId, rooms, team, maps, trades, items, progress, pending, onBusy, onEdited}: ReviewProps & {
  progress: Progress[]; pending: boolean; onBusy:(value:boolean)=>void; onEdited:(value:boolean)=>void;
}) {
  const [edits, setEdits] = useState<Record<string, Partial<Draft>>>({});
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{id:string;number:number;itemId:string}[]>([]);
  const forms = useRef(new Map<string, HTMLFormElement>());
  const submitting = useRef(false);

  const hasEdits = items.some(item=>!!edits[item.draft.id]);
  useEffect(()=>{onEdited(hasEdits)}, [hasEdits,onEdited]);

  const change = (id:string, patch:Partial<Draft>) => {
    setEdits(old => ({...old, [id]:{...old[id],...patch}}));
    setError("");
  };
  const rows = items.map(item=>{
    const id = item.draft.id;
    const d = {...item.draft,...edits[id]};
    const state = progress.find(r=>r.id===id);
    const processing = state?.stage==="reading" || state?.stage==="saving";
    const valid = !processing && !!d.title.trim() && rooms.some(r=>r.id===d.locationId)
      && team.some(u=>u.id===d.assignedToId);
    return {...item, d, flags: state?.flags ?? (processing ? [] : item.flags), processing, valid};
  });
  const repeated = (row:typeof rows[number]) => rows.find(other=>row.position>other.position &&
    !!row.d.title.trim() && other.d.title.trim().toLowerCase()===row.d.title.trim().toLowerCase() &&
    other.d.locationId===row.d.locationId);
  const ready = rows.filter(r=>r.valid && !r.duplicate && !repeated(r) && !r.flags.length);
  const selected = rows.filter(r=>chosen.includes(r.d.id));
  const invalid = selected.some(r=>!r.valid);
  const missing = rows.filter(r=>!r.processing && !team.some(u=>u.id===r.d.assignedToId));
  const toggle = (id:string, value:boolean) => {
    setChosen(old=>value ? [...old.filter(v=>v!==id),id] : old.filter(v=>v!==id));
    setError("");
  };
  async function submit() {
    if (submitting.current || pending || invalid || !selected.length || selected.length>50) return;
    const payload: WalkOrderDraft[] = [];
    for (const {d} of selected) {
      const form = forms.current.get(d.id);
      if (!form || !d.assignedToId || !form.reportValidity()) return;
      const data = new FormData(form);
      const pin = data.get("pinMapId");
      payload.push({...d,assignedToId:d.assignedToId, ...(pin ? {
        pinMapId:String(pin),pinX:Number(data.get("pinX")),pinY:Number(data.get("pinY")),
      } : {})});
    }
    if (!window.confirm("Create " + payload.length + " in-house work order" + (payload.length===1?"":"s") +
       " for the selected staff? No vendors will be contacted.")) return;
    submitting.current=true; setCreating(true); onBusy(true); setError("");
    try {
      const result = await createWalkOrders(walkthroughId, payload);
      if (!result.ok || !result.orders) {
        setError(result.error || "Check the selected findings and try again.");
        return;
      }
      setCreated(result.orders);
      setChosen([]);
      window.scrollTo({top:0});
    } catch {
      setError("Could not confirm creation. Check the linked orders first. Retrying these same findings is safe.");
    } finally {submitting.current=false; setCreating(false); onBusy(false)}
  }

  return <div className="space-y-3">
    {created.length>0 && <Card className="space-y-2 p-4" >
      <p className="font-semibold text-brand" role="status">{created.length} in-house {created.length===1?"order":"orders"} linked</p>
      <div className="flex flex-wrap gap-2">{created.map(order=><Link key={order.id}
        className={secondaryButtonClass} href={"/work-orders/"+order.id}>#{order.number}</Link>)}</div>
    </Card>}
    {rows.length===0 && !pending && <p className="py-4 text-center text-sm text-slate-600">No findings left to review.</p>}
    {rows.length>0 && <>
      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold">In-house orders</h2>
          <span className="text-sm text-slate-600">{selected.length} of {rows.length} selected</span>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          {PRIORITIES.slice().reverse().map(p=>{
            const n=rows.filter(r=>r.d.priority===p).length;
            return n>0 && <span key={p} className={"rounded-full px-2 py-1 "+(p==="urgent"?"bg-red-100 text-red-900":p==="high"?
              "bg-amber-100 text-amber-900":"bg-slate-100 text-slate-700")}>{n} {PRIORITY_LABEL[p]}</span>;
          })}
        </div>
        {missing.length>0 && <label className="block text-sm font-medium">Assign {missing.length} unassigned {missing.length===1?"issue":"issues"}
          <select className={inputClass+" mt-1"} disabled={creating} value="" onChange={e=>{
            const assignedToId=e.target.value;
            if(assignedToId) for (const r of missing) change(r.d.id,{assignedToId});
          }}>
            <option value="">Choose a teammate</option>
            {team.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>}
        <div className="flex flex-wrap gap-3 text-sm">
          <button className={secondaryButtonClass} disabled={!ready.length || creating}
            onClick={()=>setChosen(ready.slice(0,50).map(r=>r.d.id))}>Select ready ({Math.min(50,ready.length)})</button>
          <button className="text-brand" disabled={creating} onClick={()=>setChosen([])}>Clear selection</button>
        </div>
        <p className="text-xs text-slate-600">Check each draft. Possible duplicates and flagged issues need individual selection. Changes apply when you create the orders.</p>
      </Card>
      {rows.map(r=>{
        const {id,title,note,category,dueDate,locationId,priority,assignedToId}=r.d;
        const checked=chosen.includes(id);
        const earlier=repeated(r);
        return <Card key={id} className={"p-4 "+(checked?"ring-2 ring-brand":"")}>
          <label className="flex min-h-11 items-center gap-2">
            <input className="size-5 shrink-0" type="checkbox" disabled={creating || r.processing} checked={checked}
              onChange={e=>toggle(id,e.target.checked)}/>
            <span className="font-semibold">Issue {r.position}</span>
            <span className="ml-auto text-sm text-slate-600">{r.processing?"Drafting…":!r.valid?"Needs details":checked?"Selected":"Include"}</span>
          </label>
          {r.photos.length>0 && <div className="my-2 flex flex-wrap gap-2">
            {r.photos.map(src=><a key={src} href={"/files/"+src} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img loading="lazy" alt="Walkthrough photo" src={"/files/"+src} className="size-16 rounded-lg object-cover"/>
            </a>)}
          </div>}
          {(r.duplicate || earlier || !!r.flags.length) && <div className="my-2 space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            {r.duplicate && <p>Possible duplicate of <Link target="_blank" className="underline"
              href={"/work-orders/"+r.duplicate.id}>#{r.duplicate.number} {r.duplicate.title}</Link></p>}
            {earlier && <p>Similar to issue {earlier.position} on this walk.</p>}
            {r.flags.map(flag=><p key={flag}>{flag}</p>)}
          </div>}
          <form ref={el=>{if(el) forms.current.set(id,el);else forms.current.delete(id)}}
            onSubmit={e=>e.preventDefault()}>
            <fieldset disabled={creating || r.processing} className="min-w-0 space-y-3">
              <Field label="What">
                <input required className={inputClass} maxLength={120} value={title} placeholder="Short work order title"
                  onChange={e=>change(id,{title:e.target.value})}/>
              </Field>
              <Field label="Where">
                <select required className={inputClass} value={locationId || ""} onChange={e=>change(id,{locationId:e.target.value||null})}>
                  <option value="">Choose a room or building</option>
                  {rooms.map(room=><option key={room.id} value={room.id}>{room.label}</option>)}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Who">
                  <select required className={inputClass} value={assignedToId || ""} onChange={e=>change(id,{assignedToId:e.target.value||null})}>
                    <option value="">Choose…</option>{team.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </Field>
                <Field label="Priority">
                  <select className={inputClass} value={priority} onChange={e=>change(id,{priority:e.target.value as Draft["priority"]})}>
                    {PRIORITIES.map(p=><option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                  </select>
                </Field>
              </div>
              <details>
                <summary className="cursor-pointer break-words py-2 text-sm font-medium text-brand">
                  {category || "Trade"} · {dueDate ? "Due "+dueDate : "Due date"} · Notes
                </summary>
                <div className="mt-2 space-y-3">
                  <Field label="Trade">
                    <select className={inputClass} value={category||""} onChange={e=>change(id,{category:e.target.value||null})}>
                      <option value="">Not set</option>{trades.map(trade=><option key={trade}>{trade}</option>)}
                    </select>
                  </Field>
                  <Field label="Due date"><input type="date" className={inputClass} value={dueDate||""}
                    onChange={e=>change(id,{dueDate:e.target.value||null})}/></Field>
                  <Field label="Description"><textarea className={inputClass} rows={4} maxLength={2000}
                    value={note} onChange={e=>change(id,{note:e.target.value})}/></Field>
                </div>
              </details>
              <PinPicker maps={maps}/>
            </fieldset>
          </form>
        </Card>;
      })}
      <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-10 rounded-xl border border-slate-200 bg-white p-2 shadow-lg lg:bottom-2">
        {error && <p role="alert" className="mb-2 text-sm text-red-700">{error}</p>}
        {(invalid||selected.length>50) && <p className="mb-2 text-sm text-amber-900">{invalid?"Complete the title, room and owner of each selected issue.":"Select up to 50 issues at a time."}</p>}
        <button className={buttonClass+" w-full"} disabled={creating || !selected.length || pending || invalid || selected.length>50}
          onClick={()=>void submit()}>{creating?"Creating orders…": pending?"Finishing uploads…":selected.length?
            "Create "+selected.length+" in-house order"+(selected.length===1?"":"s"):"Select issues to create orders"}</button>
      </div>
    </>}
  </div>;
}
