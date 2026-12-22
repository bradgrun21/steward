"use client";
import { useState } from "react";
import Link from "next/link";
import { ActionForm, Submit } from "@/components/action-form";
import { Field, inputClass } from "@/components/ui";
import { saveManualEvent } from "@/app/actions/events";
import type { EventInput } from "@/lib/manual-events";

export function EventForm({ id, initial, timezone, back, rooms }: {
  id: string | null; initial: EventInput; timezone: string; back: string; rooms: string[];
}) {
  const [interval,repeat]=useState("0");
  const [v, set] = useState(initial);
  function bind(name: Exclude<keyof EventInput, "allDay" | "overnight">) {
    return { name, value: v[name], className: inputClass + " min-w-0",
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ ...v, [name]: e.target.value }) };
  }
  return <ActionForm action={saveManualEvent.bind(null, id)} className="space-y-4">
    <Field label="Event name"><input {...bind("title")} required maxLength={200} placeholder="Volunteer training" /></Field>
    <Field label="Date"><input {...bind("date")} type="date" required /></Field>
    {id?<p className="text-sm text-slate-600">Changes apply to this date only.</p>:<div className="grid gap-3 sm:grid-cols-2">
      <Field label="Repeat"><select className={inputClass} name="interval" value={interval} onChange={e=>repeat(e.target.value)}>
        <option value="0">Does not repeat</option><option value="7">Weekly</option><option value="14">Every two weeks</option><option value="1">Daily</option>
      </select></Field>
      {interval!=="0"&&<Field label="Occurrences" hint="Includes the first date · up to 52"><input className={inputClass} name="count" type="number" min={2} max={52} defaultValue={10} required/></Field>}
    </div>}
    <label className="flex items-center gap-2 text-sm"><input name="allDay" type="checkbox" checked={v.allDay}
      onChange={e => set({ ...v, allDay: e.target.checked })} /> All day</label>
    {!v.allDay && <>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Starts" className="min-w-0"><input {...bind("start")} type="time" required /></Field>
        <Field label="Ends" className="min-w-0"><input {...bind("end")} type="time" required /></Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="flex items-center gap-2"><input name="overnight" type="checkbox" checked={v.overnight}
          onChange={e => set({ ...v, overnight: e.target.checked })} /> Ends next day</label>
        <small>{timezone}</small>
      </div>
    </>}
    <Field label="Campus"><input {...bind("campus")} list="campus-options" placeholder="Choose or type a campus" maxLength={100} />
      <datalist id="campus-options"><option value="Mission" /><option value="Edinburg" /></datalist></Field>
    <Field label="Room or location"><input {...bind("location")} list="room-options" maxLength={200} placeholder="Auditorium" />
      <datalist id="room-options">{rooms.map((room,i) => <option key={i} value={room} />)}</datalist></Field>
    <Field label="Event details"><textarea {...bind("description")} rows={3} maxLength={5000} placeholder="Attendance, layout or instructions" /></Field>
    <div className="flex items-center gap-5"><Submit>{id ? "Save changes" : "Create event"}</Submit><Link className="st-link" href={back}>Cancel</Link></div>
  </ActionForm>;
}
