"use client";

import { DraftCheck } from "./draft-check";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { discardBillFile, discardInbound, dropDraft, readBills, readInbound, saveBill, updateDraft, type BillRow } from "@/app/actions/invoice-upload";
import { ASSET_CATEGORIES } from "@/lib/constants";
import type { BillTarget } from "@/lib/invoices";
import { shrink } from "./photo-input";
import { Items } from "./bill-items";
import type { Unit } from "./unit-picker";
import type { RoomChoice } from "./room-picker";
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
  /** set when the file came in by email rather than being chosen here */
  inboundId?: string;
  /** where this line is kept until it's recorded */
  draftId?: string;
};
export type Draft = { id: string; storedName: string; filename: string; message: string | null; inboundId: string | null; row: BillRow };

const ROW_KEYS = ["vendor", "invoiceNumber", "date", "amount", "description", "trade", "items", "vendorPhone", "vendorEmail", "vendorAddress", "attachTo", "duplicate", "unsure"] as const;
const rowOf = (l: Line): BillRow => Object.fromEntries(ROW_KEYS.map((k) => [k, l[k]])) as unknown as BillRow;
export type Emailed = { id: string; filename: string; from: string | null; subject: string | null; received: string };
type Waiting = { key: number; filename: string; error: string | null };

let nextKey = 1;


/**
 * Upload many invoice PDFs or pictures at once. Each is read into a line to
 * check, then recorded on a work order or as a new finished one.
 */
export function InvoiceBulk({
  targets,
  vendors,
  assets,
  rooms = [],
  ai,
  trades = ASSET_CATEGORIES,
  emailed = [],
  drafts = [],
}: {
  /** lines read on an earlier visit and not recorded yet */
  drafts?: Draft[];
  targets: BillTarget[];
  vendors: string[];
  assets: Unit[];
  rooms?: RoomChoice[];
  ai: boolean;
  trades?: string[];
  /** files that came in by email and are waiting to be checked */
  emailed?: Emailed[];
}) {
  const input = useRef<HTMLInputElement>(null);
  const [lines, setLines] = useState<Line[]>(() =>
    drafts.map((d) => ({ ...d.row, key: nextKey++, storedName: d.storedName, filename: d.filename, view: `/invoices/draft/${d.id}`, message: d.message, state: "ready" as const, error: null, inboundId: d.inboundId ?? undefined, draftId: d.id })),
  );
  // every edit is kept as it's made, so nothing is lost if the page closes
  const kept = useRef(new Map<string, string>());
  const [keeping, setKeeping] = useState(false);
  useEffect(() => {
    const changed = lines.filter((l) => l.draftId && l.state === "ready").filter((l) => {
      const now = JSON.stringify(rowOf(l));
      if (!kept.current.has(l.draftId!)) {
        kept.current.set(l.draftId!, now);
        return false;
      }
      return kept.current.get(l.draftId!) !== now;
    });
    if (!changed.length) return;
    setKeeping(true);
    const timer = setTimeout(async () => {
      for (const l of changed) {
        try {
          await updateDraft(l.draftId!, rowOf(l));
          kept.current.set(l.draftId!, JSON.stringify(rowOf(l)));
        } catch {}
      }
      setKeeping(false);
    }, 700);
    return () => clearTimeout(timer);
  }, [lines]);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [busy, setBusy] = useState(false);
  const [inBooks, setInBooks] = useState(false);
  const queue = useRef<{ key: number; file?: File; emailed?: Emailed }[]>([]);
  // emailed files that are being checked, saved or thrown away in this visit
  const [taken, setTaken] = useState<string[]>(() => drafts.flatMap((d) => (d.inboundId ? [d.inboundId] : [])));
  const inbox = emailed.filter((e) => !taken.includes(e.id));
  const running = useRef(false);

  // lines are kept as they're edited; only a file still being read, or an edit
  // made in the last second, could be lost by leaving
  const unsaved = keeping || waiting.some((w) => !w.error);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    const checkBack = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest("[data-workspace-back]")) return;
      if (!window.confirm("Leave invoice upload? A file or recent change is still being saved.")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("click", checkBack, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("click", checkBack, true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [unsaved]);

  async function work() {
    if (running.current) return;
    running.current = true;
    while (queue.current.length) {
      const { key, file, emailed: mail } = queue.current.shift()!;
      let problem: string | null = null;
      try {
        let result;
        if (mail) result = await readInbound(mail.id);
        else {
          const fd = new FormData();
          fd.set("file", await shrink(file!, 2200));
          result = await readBills(fd);
        }
        if ("error" in result) problem = result.error;
        else {
          const { storedName, filename, message } = result;
          const view = mail ? `/invoices/inbound/${mail.id}` : URL.createObjectURL(file!);
          setLines((ls) => [
            ...ls,
            ...result.rows.map((r) => ({ ...r, key: nextKey++, storedName, filename, view, message, state: "ready" as const, error: null, inboundId: mail?.id })),
          ]);
        }
      } catch {
        problem = mail ? "This file couldn't be opened. Check your connection and try again." : "This file didn't upload. Check your connection and add it again.";
      }
      if (problem && mail) setTaken((t) => t.filter((id) => id !== mail.id));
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

  function check(files: Emailed[]) {
    const added = files.map((emailed) => ({ key: nextKey++, emailed }));
    queue.current.push(...added);
    setTaken((t) => [...t, ...files.map((f) => f.id)]);
    setWaiting((ws) => [...ws, ...added.map((a) => ({ key: a.key, filename: a.emailed.filename, error: null }))]);
    void work();
  }

  function discard(file: Emailed) {
    if (!window.confirm(`Throw away ${file.filename}? It hasn't been recorded.`)) return;
    setTaken((t) => [...t, file.id]);
    void discardInbound(file.id);
  }

  const edit = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  async function save(line: Line): Promise<void> {
    edit(line.key, { state: "saving", error: null });
    const fd = new FormData();
    for (const k of ["storedName", "filename", "vendor", "invoiceNumber", "date", "amount", "description", "trade", "attachTo", "vendorPhone", "vendorEmail", "vendorAddress"] as const) fd.set(k, line[k]);
    fd.set("items", JSON.stringify(line.items));
    if (line.draftId) fd.set("draftId", line.draftId);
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
    // an emailed file goes back to the waiting list instead of being deleted
    if (line.inboundId) {
      if (!others) setTaken((t) => t.filter((id) => id !== line.inboundId));
      if (line.draftId) void dropDraft(line.draftId);
    } else if (line.draftId) void dropDraft(line.draftId);
    else if (!others) void discardBillFile(line.storedName);
  }

  const ready = lines.filter((l) => l.state === "ready").length;
  const saved = lines.filter((l) => l.state === "saved").length;
  const reading = waiting.filter((w) => !w.error).length;
  // a work order can only take one bill, so hide ones other lines already chose
  const takenBy = (line: Line) => new Set(lines.filter((l) => l.key !== line.key && l.attachTo).map((l) => l.attachTo));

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

      {inbox.length > 0 && (
        <section data-emailed className="rounded-xl border border-sky-200 bg-sky-50/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">
              From email <span className="font-normal text-slate-600">· {inbox.length} waiting</span>
            </h2>
            <button type="button" data-check-all onClick={() => check(inbox)} className={secondaryButtonClass}>
              {inbox.length === 1 ? "Check it" : `Check all ${inbox.length}`}
            </button>
          </div>
          <ul className="mt-3 divide-y divide-sky-100 rounded-lg border border-sky-100 bg-white">
            {inbox.map((f) => (
              <li key={f.id} data-emailed-file className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <a href={`/invoices/inbound/${f.id}`} target="_blank" rel="noreferrer" className="block truncate font-medium text-brand hover:underline">
                    {f.filename}
                  </a>
                  <span className="block truncate text-xs text-slate-500">{[f.from, f.subject, f.received].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="flex shrink-0 gap-4">
                  <button type="button" onClick={() => check([f])} className="font-medium text-brand hover:underline">
                    Check
                  </button>
                  <button type="button" onClick={() => discard(f)} className="font-medium text-red-700 hover:underline">
                    Discard
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {waiting.length > 0 && (
        <ul className="space-y-1 text-sm" aria-live="polite">
          {waiting.map((w, i) => (
            <li key={w.key} className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 ${w.error ? "bg-red-50 text-red-800" : "bg-slate-100 text-slate-600"}`}>
              <span className="min-w-0 truncate">
                <span className="font-medium">{w.filename}</span>: {w.error ?? (i === waiting.findIndex((x) => !x.error) ? (ai ? "reading…" : "opening…") : "waiting")}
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
        const used = takenBy(l);
        const done = l.state === "saved";
        return (
          <fieldset key={l.key} disabled={l.state !== "ready"} data-line className={`min-w-0 rounded-xl border bg-white p-4 shadow-sm ${done ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200"}`}>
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
                          {trades.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </Field>
                    </>
                  )}
                </div>
                <Items items={l.items} total={l.amount} assets={assets} rooms={rooms} onChange={(items) => edit(l.key, { items })} />
                {(l.attachTo || l.items.some(i=>i.assetId || i.assetIds?.length)) && (
                  <DraftCheck key={JSON.stringify([l.items,l.amount,l.attachTo])} items={JSON.stringify(l.items)} job={l.attachTo} total={l.amount} />
                )}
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
              {saved} saved, {ready} to check{reading ? `, ${reading} still being read` : ""}. <span data-kept>{keeping ? "Keeping your changes…" : "Your changes are kept, so you can leave and finish later."}</span>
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
