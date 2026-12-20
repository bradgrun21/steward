"use client";

import type { BillItem } from "@/app/actions/invoice-upload";
import { RoomPicker, type RoomChoice } from "./room-picker";
import { UnitPicker, type Unit } from "./unit-picker";

const toNumber = (s: string) => (s.trim() ? Number(s.replace(/[$,\s]/g, "")) : NaN);
const cell = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm";

/** The bill's line items as the vendor wrote them, editable before saving. */
export function Items({ items, total, assets, rooms = [], onChange, open }: { items: BillItem[]; total: string; assets: Unit[]; rooms?: RoomChoice[]; onChange: (items: BillItem[]) => void; open?: boolean }) {
  const set = (i: number, patch: Partial<BillItem>) => onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const sum = items.reduce((s, it) => s + (Number.isFinite(toNumber(it.amount)) ? toNumber(it.amount) : 0), 0);
  const off = items.length > 0 && Number.isFinite(toNumber(total)) && Math.abs(sum - toNumber(total)) > 0.005;
  return (
    <details open={open ?? items.length > 0} className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium text-brand">Line items ({items.length})</summary>
      <div className="mt-2 space-y-3">
        {items.map((it, i) => (
          <div key={it.id ?? `new-${i}`} data-item className="grid grid-cols-1 gap-2 border-b border-slate-200 pb-3 sm:grid-cols-[1fr_4.5rem_6.5rem_6.5rem_auto] sm:items-start">
            <div className="min-w-0 space-y-1">
              <input aria-label="Line description" value={it.description} onChange={(e) => set(i, { description: e.target.value })} maxLength={300} className={cell} />
              {assets.length > 0 && (
                <UnitPicker
                  units={assets}
                  value={it.assetIds ?? (it.assetId ? [it.assetId] : [])}
                  onChange={(ids) => set(i, { assetIds: ids, assetId: ids.length === 1 ? ids[0] : "", shares: ids.length > 1 ? it.shares : undefined })}
                  amount={it.amount}
                  shares={it.shares}
                  onShares={(shares) => set(i, { shares })}
                  hint={it.unitName ? `The bill says “${it.unitName}”. Pick the unit if it's in your list.` : undefined}
                />
              )}
              {rooms.length > 0 && <RoomPicker rooms={rooms} value={it.roomIds ?? []} onChange={(ids) => set(i, { roomIds: ids })} />}
              <textarea aria-label="Line detail" value={it.detail} onChange={(e) => set(i, { detail: e.target.value })} maxLength={1000} rows={it.detail.length > 90 ? 2 : 1} placeholder="Detail (optional)" className={`${cell} text-xs text-slate-600`} />
            </div>
            <input aria-label="Quantity" value={it.quantity} onChange={(e) => set(i, { quantity: e.target.value })} inputMode="decimal" placeholder="Qty" className={`${cell} text-right`} />
            <input aria-label="Price each" value={it.unit} onChange={(e) => set(i, { unit: e.target.value })} inputMode="decimal" placeholder="Each" className={`${cell} text-right`} />
            <input aria-label="Line amount" value={it.amount} onChange={(e) => set(i, { amount: e.target.value })} inputMode="decimal" placeholder="Amount" className={`${cell} text-right`} />
            <button type="button" onClick={() => onChange(items.filter((_, j) => j !== i))} className="justify-self-start py-1.5 text-sm font-medium text-red-700 hover:underline" aria-label={`Remove line ${i + 1}`}>
              Remove
            </button>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <button type="button" onClick={() => onChange([...items, { description: "", detail: "", quantity: "", unit: "", amount: "", assetId: "", unitName: "" }])} className="font-medium text-brand hover:underline">
            Add a line
          </button>
          {items.length > 0 && (
            <span data-sum className={off ? "font-semibold text-amber-800" : "text-slate-600"}>
              Lines add up to ${sum.toFixed(2)}
              {off && `, but the amount above is $${toNumber(total).toFixed(2)}`}
            </span>
          )}
        </div>
      </div>
    </details>
  );
}
