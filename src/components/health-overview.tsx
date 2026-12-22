"use client";
import { GroupSummary } from "@/components/nested-list";
import { useState } from "react";
import Link from "next/link";
import type { Snapshot } from "@/lib/repair";

type Row = Pick<Snapshot, "id" | "name" | "label" | "upper" | "band" | "loss" | "critical" | "rating"> & {
  place: string;
};
const bands = ["Review", "Monitor", "Maintain", "Incomplete"];
const color = ["text-red-700", "text-amber-800", "text-brand", "text-slate-600"];
export function HealthOverview({ rows }: { rows: Row[] }) {
  const [filter, setFilter] = useState("");
  const sorted = rows
    .filter((r) => !filter || r.band === filter)
    .sort(
      (a, b) =>
        Number(b.critical) - Number(a.critical) ||
        bands.indexOf(a.band) - bands.indexOf(b.band) ||
        a.upper - b.upper ||
        a.name.localeCompare(b.name),
    );
  return (
    <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">Equipment health</h2>
        <span className="text-sm text-slate-600">{rows.length} active</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 my-3">
        {bands.map((band, i) => (
          <button
            type="button"
            key={band}
            aria-pressed={filter === band}
            className={`rounded-xl border p-2 text-left text-sm ${color[i]} ${filter === band ? "bg-brand-soft border-brand" : "border-slate-200"}`}
            onClick={() => setFilter(filter === band ? "" : band)}
          >
            <strong className="block text-xl">{rows.filter((r) => r.band === band).length}</strong>
            {band}
          </button>
        ))}
      </div>
      <details key={filter} open={!!filter} className="st-tree st-branch">
        <GroupSummary
          compact
          icon="equipment"
          title={filter ? <span className={color[bands.indexOf(filter)]}>{filter}</span> : "All units"}
          count={sorted.length}
          summary={filter ? undefined : "Priority first"}
        />
        <div className="st-contents px-3 pb-2">
          <p className="py-2 text-xs text-slate-600">
            Ranges reflect missing records. Open a unit to see the calculation.
          </p>
          {sorted.length === 0 && <p className="text-sm">No units in this group.</p>}
          {sorted.map((r) => (
            <Link
              href={"/assets/" + r.id + "#unit-health"}
              key={r.id}
              className="flex justify-between gap-3 border-t border-slate-100 py-3 text-sm"
            >
              <div className="min-w-0 break-words">
                <strong>{r.name}</strong>
                <p>{r.place}</p>
                {r.loss && <p className="text-xs text-slate-500">Top factor · {r.loss}</p>}
              </div>
              <div className={"shrink-0 text-right " + color[bands.indexOf(r.band)]}>
                <strong>{r.label}</strong>
                <p>
                  {r.critical
                    ? "Inspect now"
                    : r.band === "Incomplete"
                      ? "Review data"
                      : r.band === "Review"
                        ? "Assess repair"
                        : r.band}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </details>
    </section>
  );
}
