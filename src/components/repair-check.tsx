"use client";
import { useState } from "react";
import Link from "next/link";
import { compareRepair, type Snapshot } from "@/lib/repair";
import { dollars } from "@/lib/money";

export function RepairCheck({ unit: u, linked = false }: { unit: Snapshot; linked?: boolean }) {
  const [manual, setManual] = useState("");
  const [selected, setSelected] = useState(() => u.current.map((r) => r.confirmed));
  const sum = u.current.reduce((n, r, i) => n + (selected[i] ? (r.cents ?? 0) : 0), 0);
  const amount = manual.trim() ? Math.round(Number(manual.replace(/[$,]/g, "")) * 100) : sum;
  const decision = compareRepair(u, amount);
  return (
    <details className="min-w-0 break-words rounded-xl border border-emerald-200 bg-white p-4 text-sm">
      <summary className="cursor-pointer font-bold text-brand-dark">
        Repair or replace?{linked ? " · " + u.name : ""}
      </summary>
      <div className="mt-3 space-y-3">
        <p>
          {linked ? "Health excluding this job" : "Equipment health"} · {u.label} · {u.rating}
        </p>
        <p>
          {u.age !== null ? u.age.toFixed(1) + " yrs" : "Age unknown"}
          {u.life ? " / " + u.life + " expected" : ""} · {u.jobs} confirmed {u.jobs === 1 ? "breakdown" : "breakdowns"}{" "}
          in 365 days
        </p>
        <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-slate-50 p-3">
          <div>
            Past repairs<strong className="block">{dollars(u.prior)}</strong>
          </div>
          <div>
            Replacement<strong className="block">{u.replacement > 0 ? dollars(u.replacement) : "Unknown"}</strong>
          </div>
        </div>
        {u.pending > 0 && (
          <p className="text-amber-800">{u.pending} history records need review. Prior costs may be incomplete.</p>
        )}
        {u.current.length > 0 && (
          <fieldset disabled={!!manual.trim()} className="min-w-0 space-y-2 disabled:opacity-50">
            <legend className="font-semibold">Include corrective lines only</legend>
            {u.current.map((r, i) => (
              <label key={i} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  disabled={r.cents === null}
                  checked={selected[i] && r.cents !== null}
                  onChange={(e) => setSelected(selected.map((v, j) => (j === i ? e.target.checked : v)))}
                />
                <span className="break-words min-w-0">
                  {r.label} · {r.cents === null ? "No price" : dollars(r.cents)}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <label className="block font-semibold">
          Repair quote ($)
          <input
            className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 p-2 text-base"
            inputMode="decimal"
            placeholder={u.current.length ? "Overrides selected lines" : "Enter repair amount"}
            value={manual}
            onChange={(e) => setManual(e.target.value)}
          />
        </label>
        {decision ? (
          <div aria-live="polite" className="rounded-xl bg-brand-soft p-3">
            <strong>{decision.title}</strong>
            <p>
              {dollars(amount)}
              {decision.percent !== null ? " · " + decision.percent + "% of replacement" : ""}
            </p>
            <p>{decision.reason}</p>
          </div>
        ) : manual.trim() || selected.some(Boolean) ? (
          <p>Enter a positive repair amount.</p>
        ) : null}
        <p className="text-xs text-slate-600">
          Planning guide only. Compare equipment-only pricing with a full installed quote, warranty and downtime. Past
          costs are shown separately. Nothing is saved or approved here.
        </p>
        <details>
          <summary className="cursor-pointer text-brand">How it works</summary>Get a replacement quote at 50%, or at 25%
          with a warning sign. Warnings include 80% of expected life used, health below 60, two breakdowns in a year or
          past repairs reaching half the equipment price.
        </details>
        {linked && (
          <Link className="block font-semibold text-brand" href={"/assets/" + u.id + "#unit-health"}>
            View unit health →
          </Link>
        )}
      </div>
    </details>
  );
}
