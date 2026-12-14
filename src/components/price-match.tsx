"use client";

import { useState, useTransition } from "react";
import { matchLine, skipLines, suggestForOpenLines } from "@/app/actions/price-book";
import { formatDate } from "@/lib/dates";
import { dollars } from "@/lib/money";
import type { OpenLine } from "@/lib/price-book";
import { PRICE_UNITS, UNIT_LABEL, guessItem, type PriceUnit } from "@/lib/price-units";
import { buttonClass, inputClass, secondaryButtonClass } from "./ui";

type Item = { id: string; trade: string; name: string; unit: PriceUnit };
type Choice = { itemId: string; trade: string; name: string; unit: PriceUnit; amount: string; hint?: string };
const NEW = "__new";

export function PriceMatch({ lines: waiting, items: initial, trades, ai }: { lines: OpenLine[]; items: Item[]; trades: string[]; ai: boolean }) {
  // The list as it was when the screen opened, so a line stays in place (marked done) after it is dealt with.
  const [lines] = useState(waiting);
  const [items, setItems] = useState(initial);
  const [done, setDone] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const start0 = (l: OpenLine): Choice => {
    const g = guessItem(`${l.description} ${l.detail ?? ""}`, initial);
    return { itemId: g?.id ?? "", trade: l.trade ?? "", name: "", unit: "job", amount: (l.cents / 100).toFixed(2), hint: g ? "Looks like this item" : undefined };
  };
  const [choice, setChoice] = useState<Record<string, Choice>>(() => Object.fromEntries(lines.map((l) => [l.id, start0(l)])));
  const pick = (l: OpenLine): Choice => choice[l.id] ?? start0(l);
  const upd = (l: OpenLine, patch: Partial<Choice>) => setChoice((c) => ({ ...c, [l.id]: { ...(c[l.id] ?? start0(l)), ...patch } }));
  const open = lines.filter((l) => !done[l.id]);

  function add(l: OpenLine) {
    const c = pick(l);
    const cents = Math.round(Number(c.amount.replace(/[$,\s]/g, "")) * 100);
    setErrors((e) => ({ ...e, [l.id]: "" }));
    start(async () => {
      const r = await matchLine(l.id, c.itemId === NEW ? { newItem: { trade: c.trade, name: c.name, unit: c.unit }, cents } : { itemId: c.itemId, cents });
      if (r.error) return setErrors((e) => ({ ...e, [l.id]: r.error! }));
      if (r.item && !items.some((i) => i.id === r.item!.id)) setItems((list) => [...list, r.item!].sort((a, b) => a.name.localeCompare(b.name)));
      setDone((d) => ({ ...d, [l.id]: r.ok ?? "Added" }));
    });
  }

  function skip(ids: string[], label: string) {
    start(async () => {
      const r = await skipLines(ids);
      if (r.error) return setNote(r.error);
      setDone((d) => ({ ...d, ...Object.fromEntries(ids.map((id) => [id, label])) }));
    });
  }

  function suggest() {
    setNote(null);
    start(async () => {
      const r = await suggestForOpenLines();
      if (!r.ok) return setNote(r.reason);
      const usable = r.suggestions.filter((x) => lines.some((l) => l.id === x.lineId) && !done[x.lineId]);
      const n = usable.length;
      setChoice((c) => {
        const next = { ...c };
        for (const s of usable) {
          const base = next[s.lineId];
          if (!base) continue;
          if (s.decision === "existing") next[s.lineId] = { ...base, itemId: s.itemId, hint: "Suggested match" };
          else if (s.decision === "new") next[s.lineId] = { ...base, itemId: NEW, trade: s.trade, name: s.name, unit: s.unit, hint: "Suggested new item" };
          else next[s.lineId] = { ...base, itemId: "", hint: "Suggested: set aside (not a reusable price)" };
        }
        return next;
      });
      setNote(n ? `Suggestions filled in for ${n} line${n === 1 ? "" : "s"}. Check each one, then add it.` : "No suggestions came back.");
    });
  }

  if (!lines.length) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">Every bill line has been added or set aside. New ones show up here as bills are recorded.</p>;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {ai && (
          <button type="button" onClick={suggest} disabled={busy || !open.length} className={buttonClass}>
            {busy ? "Working…" : "Suggest matches"}
          </button>
        )}
        <button
          type="button"
          disabled={busy || !open.some((l) => pick(l).hint?.startsWith("Suggested: set aside"))}
          onClick={() => skip(open.filter((l) => pick(l).hint?.startsWith("Suggested: set aside")).map((l) => l.id), "Set aside")}
          className={secondaryButtonClass}
        >
          Set aside all suggested
        </button>
        <span className="text-sm text-slate-500">{open.length} to go</span>
      </div>
      {note && (
        <p role="status" className="mb-3 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">
          {note}
        </p>
      )}
      <datalist id="price-trades">
        {trades.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <ul className="space-y-3">
        {lines.map((l) => {
          const c = pick(l);
          if (done[l.id]) {
            return (
              <li key={l.id} data-line-done className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-500">
                <span className="font-medium text-slate-700">{l.description}</span> · {done[l.id]}
              </li>
            );
          }
          return (
            <li key={l.id} data-line className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{l.description}</p>
                  {l.detail && <p className="text-sm text-slate-600">{l.detail}</p>}
                  <p className="mt-0.5 text-xs text-slate-500">
                    {[l.vendor ?? "Vendor not recorded", l.client, l.trade, l.date ? formatDate(l.date) : null].filter(Boolean).join(" · ")} ·{" "}
                    job #{l.number}
                  </p>
                </div>
                <p className="shrink-0 text-right text-sm text-slate-600">
                  <span className="font-semibold text-slate-900">{dollars(l.cents)}</span>
                  {l.quantity !== null && l.quantity !== 1 && <span className="block text-xs">each · billed ×{l.quantity}</span>}
                </p>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_auto_auto] sm:items-end">
                <label className="block text-xs font-medium text-slate-600">
                  Price book item
                  <select aria-label="Price book item" value={c.itemId} onChange={(e) => upd(l, { itemId: e.target.value, hint: undefined })} className={`${inputClass} mt-1`}>
                    <option value="">Choose…</option>
                    <option value={NEW}>New item…</option>
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.trade}: {it.name} ({UNIT_LABEL[it.unit]})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-600">
                  Price for one ($)
                  <input aria-label="Price for one" inputMode="decimal" value={c.amount} onChange={(e) => upd(l, { amount: e.target.value })} className={`${inputClass} mt-1`} />
                </label>
                <button type="button" disabled={busy || !c.itemId} onClick={() => add(l)} className={buttonClass}>
                  Add
                </button>
                <button type="button" disabled={busy} onClick={() => skip([l.id], "Set aside")} className={secondaryButtonClass}>
                  Set aside
                </button>
              </div>
              {c.itemId === NEW && (
                <div className="mt-2 grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_9rem]">
                  <input aria-label="New item trade" list="price-trades" placeholder="Trade" value={c.trade} onChange={(e) => upd(l, { trade: e.target.value })} className={inputClass} />
                  <input aria-label="New item name" placeholder="Item name, e.g. AC unit check, rooftop" value={c.name} onChange={(e) => upd(l, { name: e.target.value })} className={inputClass} />
                  <select aria-label="New item unit" value={c.unit} onChange={(e) => upd(l, { unit: e.target.value as PriceUnit })} className={inputClass}>
                    {PRICE_UNITS.map((u) => (
                      <option key={u} value={u}>{UNIT_LABEL[u]}</option>
                    ))}
                  </select>
                </div>
              )}
              {c.hint && <p className="mt-2 text-xs font-medium text-amber-700" data-hint>{c.hint}</p>}
              {errors[l.id] && (
                <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
                  {errors[l.id]}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
