"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { saveHours } from "@/app/actions/office-hours";
import { addDays } from "@/lib/dates";
import type { OfficeChange, WindowHours } from "@/lib/office-hours";
import { ActionForm } from "./action-form";
import { buttonClass, Field, inputClass, secondaryButtonClass } from "./ui";

const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const control = inputClass + " min-h-11 min-w-0 max-w-full px-2!";
type Draft = { mode: "unset" | "closed" | "open"; open: string; close: string };

function draft(hours: WindowHours | null): Draft {
  if (hours && hours !== "closed") return { mode: "open", open: hours.open, close: hours.close };
  return { mode: hours ?? "unset", open: "", close: "" };
}

function reversed(d: Draft) {
  return d.mode === "open" && !!d.open && !!d.close && d.open >= d.close;
}

function Hours({ day, site, value, update }: {
  day?: number;
  site: string;
  value: Draft;
  update: (next: Draft) => void;
}) {
  const suffix = day ?? "";
  const label = day === undefined ? "Office hours" : days[day];
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex min-h-11 min-w-0 flex-1 basis-60 items-center gap-2 text-sm font-medium text-slate-700">
        <span className="w-24 shrink-0">{label}</span>
        <select className={control} name={"mode" + suffix} value={value.mode}
          onChange={e => update({ ...value, mode: e.target.value as Draft["mode"] })}>
          {day !== undefined && <option value="unset">{site ? "Use client hours" : "Not set"}</option>}
          <option value="closed">Closed</option>
          <option value="open">Open</option>
        </select>
      </label>
      {value.mode === "open" && (
        <div className="grid min-w-0 flex-1 basis-72 grid-cols-2 gap-2">
          <Field label="Opens" className="min-w-0">
            <input type="time" className={control} name={"open" + suffix} value={value.open}
              aria-label={label + " opening time"} required onChange={e => update({ ...value, open: e.target.value })} />
          </Field>
          <Field label="Closes" className="min-w-0">
            <input type="time" className={control} name={"close" + suffix} value={value.close}
              aria-label={label + " closing time"} required aria-invalid={reversed(value)}
              onChange={e => update({ ...value, close: e.target.value })} />
          </Field>
        </div>
      )}
      {reversed(value) && <p className="w-full text-sm text-red-800" role="alert">Closing time must be after opening time.</p>}
    </div>
  );
}

function Save({ label, invalid }: { label: string; invalid: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending || invalid} className={buttonClass + " w-full sm:w-auto"}>
      {pending ? "Saving…" : label}
    </button>
  );
}

export function WeeklyForm({ site, revision, week }: {
  site: string;
  revision: string;
  week: (WindowHours | null)[];
}) {
  const [rows, setRows] = useState(() => days.map((_, i) => draft(week[i] ?? null)));
  const monday = rows[1];
  const canCopy = monday.mode === "closed" || (monday.mode === "open" && monday.open && monday.close && !reversed(monday));
  return (
    <ActionForm action={saveHours} className="space-y-3">
      <input type="hidden" name="action" value="week" />
      <input type="hidden" name="revision" value={revision} />
      <input type="hidden" name="site" value={site} />
      <div className="divide-y divide-slate-100">
        {[1, 2, 3, 4, 5, 6, 0].map(day => (
          <div key={day} className="py-2">
            <Hours day={day} site={site} value={rows[day]}
              update={next => setRows(rows.map((row, i) => i === day ? next : row))} />
            {day === 1 && (
              <button type="button" className="min-h-11 text-sm font-semibold text-brand hover:underline disabled:text-slate-400"
                disabled={!canCopy} onClick={() => setRows(rows.map((row, i) => i >= 2 && i <= 5 ? monday : row))}>
                Copy Monday to Tue–Fri
              </button>
            )}
          </div>
        ))}
      </div>
      <Save label="Save weekly hours" invalid={rows.some(reversed)} />
    </ActionForm>
  );
}

export function ChangeForm({ revision, sites, today, change }: {
  revision: string;
  sites: { id: string; name: string }[];
  today: string;
  change?: OfficeChange;
}) {
  const [site, setSite] = useState(change?.site ?? "");
  const [from, setFrom] = useState(change?.from ?? today);
  const [through, setThrough] = useState(change?.through ?? today);
  const [hours, setHours] = useState(() => draft(change?.hours ?? "closed"));
  const [note, setNote] = useState(change?.note ?? "");
  const missingSite = !!site && !sites.some(s => s.id === site);
  const latest = addDays(today, 365);

  function startOn(date: string) {
    if (through === from || through < date) setThrough(date);
    setFrom(date);
  }

  function restOfWeek() {
    const weekday = new Date(today + "T00:00:00Z").getUTCDay();
    setFrom(today);
    setThrough(addDays(today, (7 - weekday) % 7));
  }

  return (
    <ActionForm action={saveHours} className="space-y-4">
      <input type="hidden" name="action" value="change" />
      <input type="hidden" name="revision" value={revision} />
      <input type="hidden" name="id" value={change?.id ?? ""} />
      <Field label="Applies to">
        <select name="site" className={control} value={site} onChange={e => setSite(e.target.value)}>
          {missingSite && <option value={site} disabled>Choose a building</option>}
          <option value="">All buildings</option>
          {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="From" className="min-w-0 flex-1 basis-40">
          <input name="from" type="date" className={control} required max={latest} value={from} onChange={e => startOn(e.target.value)} />
        </Field>
        <Field label="Through" className="min-w-0 flex-1 basis-40">
          <input name="through" type="date" className={control} required min={from > today ? from : today}
            max={latest} value={through} onChange={e => setThrough(e.target.value)} />
        </Field>
        <button type="button" className={secondaryButtonClass} onClick={restOfWeek}>Today through Sunday</button>
      </div>
      <Hours site={site} value={hours} update={setHours} />
      <Field label="Internal note (optional)">
        <input name="note" className={inputClass} maxLength={100} value={note} onChange={e => setNote(e.target.value)} />
      </Field>
      <Save label={change ? "Save changes" : "Save hours and check visits"} invalid={missingSite || reversed(hours)} />
    </ActionForm>
  );
}
