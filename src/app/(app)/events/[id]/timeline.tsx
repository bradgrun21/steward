"use client";

import { useState } from "react";
import { defaults, dueTime } from "@/lib/event-timing";
import { inputClass, Field } from "@/components/ui";
import { Submit } from "@/components/action-form";
import { Scope, type Option } from "../scope";

export function Timeline({ start, end, zone, team, id, options, existing }: {
  start: number; end: number; zone: string; team: { id: string; name: string }[]; id: string; options: Option[]; existing: string[]
}) {
  const [steps, set] = useState(() => defaults.map(d => ({ ...d, owner: "", enabled: !existing.includes(d.key) })));
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", minute: "2-digit" });
  const picked = steps.filter(s => s.enabled);
  const people = <><option value="">Unassigned</option>{team.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</>;
  return <>
    <p className="text-sm text-slate-600">Choose jobs for Facilities. Times follow the event. Staff operate the equipment and doors.</p>
    <Field label="Assign selected tasks to"><select className={inputClass} value="" onChange={e => set(steps.map(s => s.enabled ? { ...s, owner: e.target.value } : s))}>
      <option value="" disabled>Choose a team member</option>{team.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
    </select></Field>
    {steps.map(s => {
      const update = (patch: Partial<typeof s>) => set(steps.map(row => row.key === s.key ? { ...row, ...patch } : row));
      const at = dueTime({ startsAt: new Date(start), endsAt: new Date(end) }, s.teardown, s.minutes);
      const label = s.teardown ? "after end" : "before start";
      return <div key={s.key} className="border-b border-slate-100 pb-3">
        <div className="flex items-start gap-2 text-sm">
          <label className="flex flex-1 items-start gap-2 font-medium">
            <input type="checkbox" className="mt-1" checked={s.enabled} onChange={e => update({ enabled: e.target.checked })} />
            <span>{s.title}{existing.includes(s.key) && <small className="block text-slate-500">Already on this date</small>}</span>
          </label>
          {s.enabled && <b className="text-teal-800">{fmt.format(at)}</b>}
        </div>
        {s.enabled && <div className="mt-1 pl-5 text-xs text-slate-600">
          <details><summary className="cursor-pointer py-1">{s.minutes} min {label} · {team.find(m => m.id === s.owner)?.name ?? "Unassigned"} · Edit</summary>
            <div className="space-y-2 py-2">
              <Field label="Task"><input required maxLength={200} className={inputClass} value={s.title} onChange={e => update({ title: e.target.value })} /></Field>
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label={"Minutes " + label}><input required className={inputClass} type="number" min="0" max="1440" value={s.minutes} onChange={e => update({ minutes: Number(e.target.value) })} /></Field>
                <Field label="Owner"><select className={inputClass} value={s.owner} onChange={e => update({ owner: e.target.value })}>{people}</select></Field>
              </div>
            </div>
          </details>
        </div>}
      </div>;
    })}
    <input type="hidden" name="steps" value={JSON.stringify(picked.map(s => ({ ...s, owner: s.owner || null })))} />
    <Scope options={options} id={id} hint="Timed events only. Each date gets its own checklist." />
    <p className="text-xs text-slate-600">Existing scheduled steps and matching task names stay unchanged. Review similar Asana tasks before saving.</p>
    {!!picked.length && <Submit>Apply schedule ({picked.length})</Submit>}
  </>;
}
