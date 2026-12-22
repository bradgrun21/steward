"use client";
import { useState } from "react";
import { Field, inputClass } from "@/components/ui";
import { Submit } from "@/components/action-form";
import { Scope, type Option } from "../scope";
import { availability, poolKey, windowFor, type Hold, type Pool } from "@/lib/reservations";

export function Reserve({ need,catalog, holds, plan, start, end, options, id, destination }: {
  need?:{name:string;quantity:number};catalog: Pool[]; holds: Hold[]; plan: string; start: number; end: number; options: Option[]; id: string; destination: string
}) {
  const [term, search] = useState("");
  const [key, choose] = useState("");
  const [quantity, count] = useState("1");
  const [before, setup] = useState("0");
  const [after, reset] = useState("0");
  const pool = catalog.find(p => p.key === key);
  const matches = catalog.filter(p => [p.name, p.origin, p.campus, ...p.spots].join(" ").toLowerCase().includes(term.toLowerCase().trim()));
  const previous = holds.find(h => h.plan === plan && poolKey(h.booking) === key)?.booking;
  const range = windowFor(start, end, { before: Number(before), after: Number(after) });
  const { peak, conflicts } = availability(holds, plan, key, range.start, range.end);
  const balance = (pool?.count ?? 0) - peak - Number(quantity);
  return <>
    {need&&<p className="rounded-xl bg-teal-50 p-3 text-sm"><b>Layout · {need.quantity} {need.name}</b><br/>Choose the matching item and check the unit. The quantity replaces any existing reservation for this item and building.</p>}
    <input type="search" placeholder="Search equipment or building" aria-label="Search equipment or building" className={inputClass}
      value={term} onChange={e => { search(e.target.value); choose("") }} />
    <Field label="Equipment and pickup building">
      <select required name="pool" className={inputClass} value={key} onChange={e => {
        const value = e.target.value;
        choose(value);
        const b = holds.find(h => h.plan === plan && poolKey(h.booking) === value)?.booking;
        count(String(need?.quantity??b?.quantity ?? 1)); setup(String(b?.before ?? 0)); reset(String(b?.after ?? 0));
      }}>
        <option value="">{matches.length ? "Choose equipment" : "No matching inventory"}</option>
        {matches.map(p => <option key={p.key} value={p.key}>{p.name} · {p.origin} · {p.count} {p.unit} counted</option>)}
      </select>
    </Field>
    {pool && <>
      <input type="hidden" name="previous" value={JSON.stringify(previous ?? null)} />
      <input type="hidden" name="unit" value={pool.unit} />
      <div className="text-sm wrap-anywhere">{pool.spots.join(" / ")}</div>
      {previous&&need&&<p className="text-sm">Already reserved here · {previous.quantity} {previous.unit}</p>}
      <Field label={"Quantity " + pool.unit}><input className={inputClass} type="number" inputMode="numeric" min={1} max={999999} required name="quantity" value={quantity} onChange={e => count(e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Setup minutes"><input type="number" className={inputClass} min={0} max={1440} name="before" required value={before} onChange={e => setup(e.target.value)} /></Field>
        <Field label="Reset minutes"><input type="number" className={inputClass} min={0} max={1440} name="after" required value={after} onChange={e => reset(e.target.value)} /></Field>
      </div>
      <div aria-live="polite" className={"rounded-xl p-3 text-sm space-y-1 wrap-anywhere " + (balance < 0 || pool.incomplete || pool.campus !== destination ? "bg-amber-50" : "bg-emerald-50")}>
        <b>On this date · {balance < 0 ? "Short " + (-balance) : balance + " remaining"}</b>
        <p>{pool.count} counted · {peak} in use at peak by other events</p>
        {pool.incomplete && <p>Some spots still need a count.</p>}
        {conflicts.map(h => <p key={h.plan}>{h.title} · {h.booking.quantity}</p>)}
        {!destination ? <p>Confirm the event campus under Contact & campus.</p> : pool.campus !== destination && <p>Transfer needed · {pool.campus} → {destination}</p>}
      </div>
      <Scope options={options} id={id} hint="Availability varies by date. Existing reservations on other dates stay unchanged. Check Inventory for shortages after saving." />
      <Submit confirm={balance < 0 ? "Save this short request for follow-up?" : undefined}>{previous ? "Update reservation" : "Reserve equipment"}</Submit>
    </>}
  </>;
}
