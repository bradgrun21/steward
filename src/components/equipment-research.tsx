"use client";

import { GroupSummary } from "@/components/nested-list";
import Link from "next/link";
import { useState, useTransition, useRef } from "react";
import { applyEquipment, approveResearch, researchEquipment } from "@/app/actions/equipment";
import { estimate, priceChange, topics, type Finding } from "@/lib/equipment";
import { dollars } from "@/lib/money";
import { buttonClass, secondaryButtonClass, inputClass } from "./ui";

type Unit = { id: string; name: string; model: string | null; manufacturer: string | null };

export function ResearchControls({
  units,
  bulk = false,
  grouped = false,
  enabled,
}: {
  units: Unit[];
  bulk?: boolean;
  grouped?: boolean;
  enabled: boolean;
}) {
  const [busy, start] = useTransition();
  const stop = useRef(false);
  const [picked, setPicked] = useState<string[]>(bulk ? [] : units.map((u) => u.id));
  const [limit, setLimit] = useState(4);
  const [results, setResults] = useState<Record<string, string>>({});
  const [options, setOptions] = useState<string[]>(["Pricing"]);
  const ready = units.filter((u) => u.model?.trim() && u.manufacturer?.trim());
  const selected = ready.filter((u) => picked.includes(u.id));
  const count = selected.length;
  const missing = units.length - ready.length;
  if (!enabled)
    return <p className="mb-3 text-sm text-slate-600">Online research unavailable. Invoice review still works.</p>;
  if (!bulk && missing)
    return (
      <Link className="text-brand underline" href={`/assets/${units[0].id}/edit`}>
        Add manufacturer and model to research this unit
      </Link>
    );
  function run() {
    stop.current = false;
    setResults({});
    start(async () => {
      for (const unit of selected) {
        if (stop.current) break;
        setResults((prev) => ({ ...prev, [unit.id]: "Researching…" }));
        try {
          const result = await researchEquipment(unit.id, options, limit);
          setResults((prev) => ({ ...prev, [unit.id]: result }));
          if (result.includes("failed") || result.includes("unavailable")) break;
        } catch {
          setResults((prev) => ({ ...prev, [unit.id]: "Connection interrupted. Check asset before retrying." }));
          break;
        }
      }
    });
  }
  return (
    <details className={grouped ? "st-branch" : "st-tree st-branch mb-4 text-sm"}>
      <GroupSummary icon="search" title={bulk ? "Bulk equipment research" : "Research equipment"} />
      <div className="st-contents p-4">
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <p>USD per unit · Equipment only. Excludes installation, labor, freight, permits and tax.</p>
          {bulk && (
            <div>
              <p>
                {ready.length} ready · {missing} missing make or model
              </p>
              <button
                type="button"
                className="py-2 text-brand underline"
                onClick={() => setPicked(count === ready.length ? [] : ready.map((u) => u.id))}
              >
                {count === ready.length ? "Clear selection" : "Select all ready"}
              </button>
              <div className="max-h-52 overflow-auto divide-y divide-slate-100">
                {units.map((u) => (
                  <label key={u.id} className="flex gap-2 py-3">
                    <input
                      type="checkbox"
                      disabled={!u.model?.trim() || !u.manufacturer?.trim()}
                      checked={picked.includes(u.id)}
                      onChange={(e) => setPicked(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id))}
                    />
                    {u.name} · {u.manufacturer} {u.model}
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            {topics.map((t) => (
              <label key={t} className="flex items-center gap-2 py-1.5">
                <input
                  type="checkbox"
                  checked={options.includes(t)}
                  onChange={(e) => setOptions(e.target.checked ? [...options, t] : options.filter((x) => x !== t))}
                />
                {t}
              </label>
            ))}
          </div>
          <label className="block">
            Web searches per unit
            <select className={inputClass} value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
              <option value={2}>Quick · up to 2</option>
              <option value={4}>Standard · up to 4</option>
              <option value={8}>Research deeper · up to 8</option>
            </select>
          </label>
          <p className="text-slate-600">
            Sends make, model and installation year to Anthropic. Up to {count} paid AI requests and {count * limit}{" "}
            searches. Token fees vary. Keep this page open.
          </p>
          <button type="button" className={buttonClass} disabled={!count || !options.length || busy} onClick={run}>
            {busy ? "Researching…" : "Approve paid research · " + count + " selected"}
          </button>
        </fieldset>
        {busy && bulk && (
          <button type="button" className={secondaryButtonClass} onClick={() => (stop.current = true)}>
            Stop after current unit
          </button>
        )}
        <div role="status">
          {units
            .filter((u) => results[u.id])
            .map((u) => (
              <div className="p-3" key={u.id}>
                <Link href={`/assets/${u.id}`} className="underline">
                  {u.name}
                </Link>{" "}
                · {results[u.id]}
              </div>
            ))}
        </div>
      </div>
    </details>
  );
}

export function Review({
  id,
  runId,
  rows,
  approved,
  original,
  replacement,
}: {
  original: number | null;
  replacement: number | null;
  id: string;
  runId: string;
  rows: Finding[];
  approved: number[];
}) {
  const [busy, start] = useTransition();
  const [message, setMessage] = useState("");
  const [indices, setIndices] = useState(approved);
  const chosen = rows.filter((row, i) => row.price && indices.includes(i));
  const prices = chosen.length ? chosen : rows;
  const change = priceChange(prices);
  const [confirming, setConfirming] = useState(false);
  const selected = rows.filter((_, i) => indices.includes(i));
  const originals = chosen.filter((r) => r.price?.period === "Original");
  const replacements = chosen.filter((r) => r.price?.period === "Replacement");
  const conflict = originals.length > 1 || replacements.length > 1;
  const invalid = chosen.some((r) => r.price!.cents < 100 || r.price!.cents > 2147483647);
  function apply() {
    start(async () => {
      try {
        setMessage(await applyEquipment(id, runId, indices, { original, replacement }));
      } catch {
        setMessage("Could not apply. Refresh to check the unit before retrying.");
      }
      setConfirming(false);
    });
  }
  return (
    <div className="space-y-3 py-3">
      {rows.some((row) => row.price) && (
        <p className="font-medium">{chosen.length ? "Selected price sources" : "All price sources"}</p>
      )}
      {rows.some((r) => r.price) &&
        (["Original", "Replacement"] as const).map((period) => {
          const e = estimate(prices, period);
          return (
            <div key={period} className="rounded-lg bg-slate-50 p-3">
              <div>{period} estimate</div>
              <strong className="text-lg">
                {e ? dollars(e.low) + (e.high !== e.low ? " – " + dollars(e.high) : "") : "Unknown"}
              </strong>
              {e && (
                <div>
                  {e.confidence} confidence · {e.sources} source domain{e.sources === 1 ? "" : "s"}
                </div>
              )}
            </div>
          );
        })}
      {change && (
        <p>
          Estimated equipment price change · <strong>{change}</strong>
        </p>
      )}
      {rows.some((r) => r.price) && (
        <p>
          Estimates use exact models first. Confidence reflects agreement across sources. Check dates and model fit
          before saving.
        </p>
      )}
      {rows.map((row, i) => (
        <div key={i} className="border-t border-slate-100 pt-3 break-words">
          <label className="flex gap-2 items-start">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0"
              checked={indices.includes(i)}
              disabled={busy}
              onChange={(e) => {
                setConfirming(false);
                setMessage("");
                setIndices(e.target.checked ? [...indices, i] : indices.filter((n) => n !== i));
              }}
            />
            <span>
              <strong>{row.price ? row.price.period + " · " + dollars(row.price.cents) : row.topic}</strong>
              <br />
              {row.note}
            </span>
          </label>
          <details className="ml-6 mt-1 text-slate-600">
            <summary className="cursor-pointer text-brand">Evidence · {new URL(row.url).hostname}</summary>
            <p className="my-2">{row.quote}</p>
            <a className="underline" href={row.url} target="_blank" rel="noreferrer">
              Open source →
            </a>
          </details>
        </div>
      ))}
      <button
        className={buttonClass}
        type="button"
        disabled={busy}
        onClick={() =>
          start(async () => {
            try {
              setMessage(
                (await approveResearch(id, runId, indices))
                  ? "Selection saved to research."
                  : "Asset changed. Refresh and review again.",
              );
            } catch {
              setMessage("Could not save. Try again.");
            }
          })
        }
      >
        Save selection ({indices.length})
      </button>
      {conflict ? (
        <p>Select one price per period to apply. You can bookmark multiple prices.</p>
      ) : invalid ? (
        <p>Choose a price between $1 and $21 million.</p>
      ) : (
        indices.length > 0 && (
          <div className="mt-3">
            {!confirming ? (
              <button
                type="button"
                className={secondaryButtonClass}
                disabled={busy}
                onClick={() => {
                  setConfirming(true);
                  setMessage("");
                }}
              >
                Apply
              </button>
            ) : (
              <div className="rounded-xl bg-brand-soft p-4 space-y-3 text-slate-800">
                <h3 className="font-bold text-brand-dark">Review changes</h3>
                {originals.map((r) => (
                  <p key="original">
                    Original estimate · {original === null ? "Unset" : dollars(original)} →{" "}
                    <strong>{dollars(r.price!.cents)}</strong>
                  </p>
                ))}
                {replacements.map((r) => (
                  <p key="replacement">
                    Replacement cost · {replacement === null ? "Unset" : dollars(replacement * 100)} →{" "}
                    <strong>{dollars(Math.round(r.price!.cents / 100) * 100)}</strong> · updates the capital plan in
                    whole dollars.
                  </p>
                ))}
                {selected
                  .filter((r) => !r.price)
                  .map((r, i) => (
                    <p key={i}>
                      <strong>{r.topic}</strong> · {r.note}
                    </p>
                  ))}
                {selected.some((r) => r.topic === "Parts") && (
                  <p>Confirm part numbers and sizes against the unit before applying.</p>
                )}
                {selected.some((r) => r.topic === "Manuals") && (
                  <p>
                    Steward will request the selected manuals from their sources. Direct PDFs up to 15 MB are copied.
                    Other sources stay linked.
                  </p>
                )}
                <p>Price paid stays unchanged. No tasks are scheduled automatically.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={buttonClass} disabled={busy} onClick={apply}>
                    {busy ? "Applying…" : "Confirm changes"}
                  </button>
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    disabled={busy}
                    onClick={() => setConfirming(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )
      )}
      <p className="font-medium text-brand" role="status">
        {message}
      </p>
    </div>
  );
}
