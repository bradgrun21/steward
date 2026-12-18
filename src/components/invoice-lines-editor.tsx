"use client";

import { useState } from "react";
import { saveInvoiceLines, type BillItem } from "@/app/actions/invoice-upload";
import { ActionForm, Submit } from "./action-form";
import { Items } from "./bill-items";
import type { RoomChoice } from "./room-picker";
import type { Unit } from "./unit-picker";

const toNumber = (s: string) => (s.trim() ? Number(s.replace(/[$,\s]/g, "")) : NaN);

/** Fix the lines of a bill that is already recorded: wording, amounts, units and how each line is split. */
export function InvoiceLinesEditor({ workOrderId, initial, total, units, rooms = [] }: { workOrderId: string; initial: BillItem[]; total: string; units: Unit[]; rooms?: RoomChoice[] }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(initial);
  const [setTotal, setSetTotal] = useState(false);
  const sum = items.reduce((s, it) => s + (Number.isFinite(toNumber(it.amount)) ? toNumber(it.amount) : 0), 0);
  const off = items.length > 0 && Math.abs(sum - toNumber(total)) > 0.005;
  if (!open)
    return (
      <button
        type="button"
        data-edit-lines
        onClick={() => {
          setItems(initial);
          setSetTotal(false);
          setOpen(true);
        }}
        className="mt-3 text-sm font-medium text-brand hover:underline"
      >
        {initial.length ? "Edit lines, units and rooms" : "Add line items"}
      </button>
    );
  return (
    <div data-lines-editor className="mt-3">
      <ActionForm action={saveInvoiceLines.bind(null, workOrderId)}>
        <input type="hidden" name="items" value={JSON.stringify(items)} />
        <Items items={items} total={total} assets={units} rooms={rooms} onChange={setItems} open />
        {off && (
          <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="setTotal" value="1" checked={setTotal} onChange={(e) => setSetTotal(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
            Change the invoice total to ${sum.toFixed(2)} to match
          </label>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Submit>Save lines</Submit>
          <button type="button" onClick={() => setOpen(false)} className="text-sm font-medium text-slate-600 hover:underline">
            Close
          </button>
        </div>
      </ActionForm>
    </div>
  );
}
