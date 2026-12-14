"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { discardBillFile, readBills, saveBill, type BillItem, type BillRow } from "@/app/actions/invoice-upload";
import { ASSET_CATEGORIES } from "@/lib/constants";
import type { BillTarget } from "@/lib/invoices";
import { shrink } from "./photo-input";
import { Field, buttonClass, inputClass, secondaryButtonClass } from "./ui";

type Line = BillRow & {
  key: number;
  storedName: string;
  filename: string;
  view: string;
  message: string | null;
  state: "ready" | "saving" | "saved";
  error: string | null;
  saved?: { id: string; number: number };
};
type Waiting = { key: number; filename: string; error: string | null };

let nextKey = 1;

const toNumber = (s: string) => (s.trim() ? Number(s.replace(/[$,\s]/g, "")) : NaN);
export type Unit = { id: string; name: string };
const cell = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm";

/** The bill's line items as the vendor wrote them, editable before saving. */
function Items({ items, total, assets, onChange }: { items: BillItem[]; total: string; assets: Unit[]; onChange: (items: BillItem[]) => void }) {
  const set = (i: number, patch: Partial<BillItem>) => onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const sum = items.reduce((s, it) => s + (Number.isFinite(toNumber(it.amount)) ? toNumber(it.amount) : 0), 0);
  const off = items.length > 0 && Number.isFinite(toNumber(total)) && Math.abs(sum - toNumber(total)) > 0.005;
  return (
    <details open={items.length > 0} className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium text-brand">Line items ({items.length})</summary>
      <div className="mt-2 space-y-3">
        {items.map((it, i) => (
          <div key={i} data-item className="grid gap-2 border-b border-slate-200 pb-3 sm:grid-cols-[1fr_4.5rem_6.5rem_6.5rem_auto] sm:items-start">
            <div className="space-y-1">
              <input aria-label="Line description" value={it.description} onChange={(e) => set(i, { description: e.target.value })} maxLength={300} className={cell} />
              {assets.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <select aria-label="Unit this line is for" value={it.assetId} onChange={(e) => set(i, { assetId: e.target.value })} className={`${cell} sm:w-auto sm:max-w-xs`}>
                    <option value="">No particular unit</option>
                    {assets.map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                  {it.unitName && !it.assetId && <span className="text-xs text-amber-800">The bill says “{it.unitName}”. Pick the unit if it&apos;s in your list.</span>}
                </div>
              )}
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

/**
 * Upload many invoice PDFs or pictures at once. Each is read into a line to
 * check, then recorded on a work order or as a new finished one.
 */
export function InvoiceBulk({ targets, vendors, assets, ai }: { targets: BillTarget[]; vendors: string[]; assets: Unit[]; ai: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [busy, setBusy] = useState(false);
  const [inBooks, setInBooks] = useState(false);
  const queue = useRef<{ key: number; file: File }[]>([]);
  const running = useRef(false);

  // leaving with unsaved lines would lose the typing
  const unsaved = lines.some((l) => l.state !== "saved") || waiting.some((w) => !w.error);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  async function work() {
    if (running.current) return;
    running.current = true;
    while (queue.current.length) {
      const { key, file } = queue.current.shift()!;
      let problem: string | null = null;
      try {
        const fd = new FormData();
        fd.set("file", await shrink(file, 2200));
        const result = await readBills(fd);
        if ("error" in result) problem = result.error;
        else {
          const view = URL.createObjectURL(file);
          setLines((ls) => [
            ...ls,
            ...result.rows.map((r) => ({ ...r, key: nextKey++, storedName: result.storedName, filename: result.filename, view, message: result.message, state: "ready" as const, error: null })),
          ]);
        }
      } catch {
        problem = "This file didn't upload. Check your connection and add it again.";
      }
      setWaiting((ws) => (problem ? ws.map((w) => (w.key === key ? { ...w, error: problem } : w)) : ws.filter((w) => w.key !== key)));
    }
    running.current = false;
  }

  function onFiles() {
    const files = [...(input.current?.files ?? [])].slice(0, 100);
    if (!files.length) return;
    const added = files.map((file) => ({ key: nextKey++, file }));
    queue.current.push(...added);
    setWaiting((ws) => [...ws, ...added.map((a) => ({ key: a.key, filename: a.file.name, error: null }))]);
    if (input.current) input.current.value = "";
    void work();
  }

  const edit = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  async function save(line: Line): Promise<void> {
    edit(line.key, { state: "saving", error: null });
    const fd = new FormData();
    for (const k of ["storedName", "filename", "vendor", "invoiceNumber", "date", "amount", "description", "trade", "attachTo", "vendorPhone", "vendorEmail", "vendorAddress"] as const) fd.set(k, line[k]);
    fd.set("items", JSON.stringify(line.items));
    if (inBooks) fd.set("inBooks", "1");
    try {
      const result = await saveBill(fd);
      if ("error" in result) edit(line.key, { state: "ready", error: result.error });
      else edit(line.key, { state: "saved", saved: result });
    } catch {
      edit(line.key, { state: "ready", error: "This didn't save. Check your connection and try again." });
    }
  }

  async function saveAll() {
    setBusy(true);
    for (const l of lines.filter((x) => x.state === "ready")) await save(l);
    setBusy(false);
  }

  function remove(line: Line) {
    const others = lines.some((l) => l.key !== line.key && l.storedName === line.storedName);
    setLines((ls) => ls.filter((l) => l.key !== line.key));
    if (!others) void discardBillFile(line.storedName);
  }

  const ready = lines.filter((l) => l.state === "ready").length;
  const saved = lines.filter((l) => l.state === "saved").length;
  const reading = waiting.filter((w) => !w.error).length;
  // a work order can only take one bill, so hide ones other lines already chose
  const taken = (line: Line) => new Set(lines.filter((l) => l.key !== line.key && l.attachTo).map((l) => l.attachTo));

  return (
    <div className="space-y-4">
      <datalist id="vendor-names">
        {vendors.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      <div className="rounded-xl border-2 border-dashed border-slate-300 bg-white p-6 text-center">
        <input ref={input} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={onFiles} className="sr-only" aria-label="Invoice files" />
        <button type="button" onClick={() => input.current?.click()} className={buttonClass}>
          Choose invoice files
        </button>
        <p className="mt-2 text-sm text-slate-500">
          PDFs or pictures, as many as you like (up to 100 at a time, 15 MB each).{" "}
          {ai ? "Each one is read for you to check before anything is saved." : "Automatic reading isn't set up, so you type the details for each file."}
        </p>
      </div>

      {waiting.length > 0 && (
        <ul className="space-y-1 text-sm" aria-live="polite">
          {waiting.map((w, i) => (
            <li key={w.key} className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 ${w.error ? "bg-red-50 text-red-800" : "bg-slate-100 text-slate-600"}`}>
              <span className="min-w-0 truncate">
                <span className="font-medium">{w.filename}</span>: {w.error ?? (i === waiting.findIndex((x) => !x.error) ? (ai ? "reading…" : "uploading…") : "waiting")}
              </span>
              {w.error && (
                <button type="button" onClick={() => setWaiting((ws) => ws.filter((x) => x.key !== w.key))} className="shrink-0 font-medium hover:underline">
                  Dismiss
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {lines.map((l) => {
        const used = taken(l);
        const done = l.state === "saved";
        return (
          <fieldset key={l.key} disabled={l.state !== "ready"} data-line className={`rounded-xl border bg-white p-4 shadow-sm ${done ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200"}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
              <a href={l.view} target="_blank" rel="noreferrer" className="min-w-0 truncate font-medium text-brand hover:underline">
                {l.filename}
              </a>
              {done ? (
                <span className="font-semibold text-emerald-800">
                  Saved on{" "}
                  <Link href={`/work-orders/${l.saved!.id}`} className="underline">
                    work order #{l.saved!.number}
                  </Link>
                  , file attached
                </span>
              ) : (
                <button type="button" onClick={() => remove(l)} className="font-medium text-red-700 hover:underline">
                  Remove
                </button>
              )}
            </div>
            {!done && (
              <>
                {l.message && <p className="mb-3 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">{l.message}</p>}
                {l.duplicate && <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{l.duplicate} Remove this line unless it is a different bill.</p>}
                {l.unsure.length > 0 && (
                  <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    <p className="font-semibold">Double-check these:</p>
                    <ul className="list-disc pl-5">
                      {l.unsure.map((u, i) => (
                        <li key={i}>{u}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Vendor">
                    <input value={l.vendor} onChange={(e) => edit(l.key, { vendor: e.target.value })} list="vendor-names" maxLength={120} className={inputClass} />
                  </Field>
                  <Field label="Invoice number">
                    <input value={l.invoiceNumber} onChange={(e) => edit(l.key, { invoiceNumber: e.target.value })} maxLength={60} className={inputClass} />
                  </Field>
                  <Field label="Invoice date">
                    <input type="date" value={l.date} onChange={(e) => edit(l.key, { date: e.target.value })} className={inputClass} />
                  </Field>
                  <Field label="Amount ($)">
                    <input value={l.amount} onChange={(e) => edit(l.key, { amount: e.target.value })} inputMode="decimal" placeholder="385.00" className={inputClass} />
                  </Field>
                </div>
                <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_2fr_1fr]">
                  <Field label="Goes with">
                    <select value={l.attachTo} onChange={(e) => edit(l.key, { attachTo: e.target.value })} className={inputClass}>
                      <option value="">A new finished work order</option>
                      {targets
                        .filter((t) => !used.has(t.id))
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            #{t.number} {t.title.slice(0, 60)}
                            {t.vendorName ? ` (${t.vendorName})` : ""}
                          </option>
                        ))}
                    </select>
                  </Field>
                  {!l.attachTo && (
                    <>
                      <Field label="What it was for">
                        <input value={l.description} onChange={(e) => edit(l.key, { description: e.target.value })} maxLength={200} className={inputClass} />
                      </Field>
                      <Field label="Trade">
                        <select value={l.trade} onChange={(e) => edit(l.key, { trade: e.target.value })} className={inputClass}>
                          <option value="">Not set</option>
                          {ASSET_CATEGORIES.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </Field>
                    </>
                  )}
                </div>
                <Items items={l.items} total={l.amount} assets={assets} onChange={(items) => edit(l.key, { items })} />
                {l.error && (
                  <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
                    {l.error}
                  </p>
                )}
                <div className="mt-3">
                  <button type="button" onClick={() => save(l)} className={secondaryButtonClass}>
                    {l.state === "saving" ? "Saving…" : "Save this one"}
                  </button>
                </div>
              </>
            )}
          </fieldset>
        );
      })}

      {lines.length > 0 && (
        <div className="sticky bottom-20 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-lg sm:bottom-4">
          <div className="text-sm text-slate-600">
            <p role="status">
              {saved} saved, {ready} to check{reading ? `, ${reading} still being read` : ""}.
            </p>
            <label className="mt-1 flex items-center gap-2">
              <input type="checkbox" checked={inBooks} onChange={(e) => setInBooks(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
              These are already in our accounting books
            </label>
          </div>
          <button type="button" disabled={busy || ready === 0} onClick={saveAll} className={buttonClass}>
            {busy ? "Saving…" : `Save all ${ready}`}
          </button>
        </div>
      )}
    </div>
  );
}
