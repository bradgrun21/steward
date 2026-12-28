"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { discardInbound, dropDraft, readBills, readInbound, saveBill, updateDraft, type BillRow } from "@/app/actions/invoice-upload";
import { ASSET_CATEGORIES } from "@/lib/constants";
import type { BillTarget } from "@/lib/invoices";
import { shrink } from "./photo-input";
import { checkLine, InvoiceReview, type ReviewLine } from "./invoice-review";
import { Icon } from "./icon";
import type { Unit } from "./unit-picker";
import type { RoomChoice } from "./room-picker";
import { buttonClass, secondaryButtonClass } from "./ui";

export type Draft = {
  id: string;
  storedName: string;
  filename: string;
  message: string | null;
  inboundId: string | null;
  sender?: string | null;
  received?: string | null;
  row: BillRow;
};

const ROW_KEYS = [
  "vendor", "invoiceNumber", "date", "amount", "description", "trade", "items", "vendorPhone", "vendorEmail", "vendorAddress",
  "attachTo", "duplicate", "unsure", "kind", "scope", "workOrderNumber", "subject", "sourceFilename", "reason",
] as const;
const rowOf = (l: ReviewLine): BillRow => Object.fromEntries(ROW_KEYS.map((k) => [k, l[k]])) as unknown as BillRow;
// Duplicate warnings can change when another file arrives. Refreshing a
// warning isn't an edit and should never write the rest of the row back.
const editKey = (row: BillRow) => JSON.stringify({ ...row, duplicate: null });
export type Emailed = { id: string; filename: string; from: string | null; subject: string | null; received: string };
type Waiting = { key: number; filename: string; error: string | null };

let nextKey = 1;

function fromDraft({ row, id, ...meta }: Draft): ReviewLine {
  return {
    ...row, kind: row.kind ?? "unknown", scope: row.scope ?? "unknown", ...meta, draftId: id,
    state: "ready", error: null, newOrder: false, inBooks: false, saved: undefined,
  };
}

/** Forwarded invoices and quotes use the same review as uploaded files.
 * A draft survives navigating away. An approval is never auto-saved. */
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
  drafts?: Draft[];
  targets: BillTarget[];
  vendors: string[];
  assets: Unit[];
  rooms?: RoomChoice[];
  ai: boolean;
  trades?: string[];
  emailed?: Emailed[];
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [changes, setChanges] = useState(new Map<string, ReviewLine | null>());
  // A refresh can add newly read emails. Retain unsaved edits and receipts,
  // and never append the same draft twice if a manual read raced the worker.
  const lines = useMemo(() => {
    const rows = new Map(drafts.map((d) => [d.id, fromDraft(d)]));
    for (const [id, line] of changes) {
      if (!line) {
        rows.delete(id);
        continue;
      }
      const fresh = rows.get(id);
      const sameDocument = fresh && fresh.kind === line.kind && fresh.vendor === line.vendor &&
        fresh.invoiceNumber === line.invoiceNumber && fresh.date === line.date && fresh.amount === line.amount;
      rows.set(id, sameDocument ? { ...line, duplicate: fresh.duplicate } : line);
    }
    return Array.from(rows.values());
  }, [drafts, changes]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [taken, setTaken] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const queue = useRef<{ key: number; file?: File; emailed?: Emailed }[]>([]);
  const running = useRef(false);
  const prepared = new Set(lines.map((l) => l.inboundId));
  const inbox = emailed.filter((e) => !prepared.has(e.id) && !taken.includes(e.id));
  const reading = waiting.filter((w) => !w.error).length;

  const kept = useRef(new Map<string, string>());
  const [keeping, setKeeping] = useState(false);
  const [saveError, setSaveError] = useState(false);
  useEffect(() => {
    const changed = lines.filter((l) => l.state === "ready").filter((l) => {
      const now = editKey(rowOf(l));
      if (!kept.current.has(l.draftId)) kept.current.set(l.draftId, now);
      return changes.has(l.draftId) && kept.current.get(l.draftId) !== now;
    });
    setKeeping(changed.length > 0);
    if (!changed.length) return;
    const timer = setTimeout(async () => {
      let failed = false;
      for (const l of changed) {
        try {
          const row = rowOf(l);
          await updateDraft(l.draftId, row);
          kept.current.set(l.draftId, editKey(row));
        } catch {
          failed = true;
        }
      }
      setSaveError(failed);
      setKeeping(false);
    }, 700);
    return () => clearTimeout(timer);
  }, [lines, changes]);

  const unsaved = keeping || saveError || reading > 0 || busy;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    const checkBack = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest("[data-workspace-back]")) return;
      if (!window.confirm("Leave the invoice inbox? A file or recent change is still being saved.")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("click", checkBack, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("click", checkBack, true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [unsaved]);

  useEffect(() => {
    if (unsaved) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, inbox.length ? 15000 : 45000);
    return () => clearInterval(timer);
  }, [inbox.length, router, unsaved]);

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
        else if (!result.rows.length || result.rows.some((r) => !r.draftId)) problem = "Refresh to check this file.";
        else {
          const { storedName, filename, message, rows } = result;
          setChanges((current) => {
            const next = new Map(current);
            for (const row of rows) {
              const id = row.draftId!;
              if (!next.has(id)) next.set(id, fromDraft({
                row, id, storedName, filename, message, inboundId: mail?.id ?? null,
                sender: mail?.from, received: mail?.received,
              }));
            }
            return next;
          });
          setExpanded((id) => id ?? rows[0].draftId!);
        }
      } catch {
        problem = "Couldn’t open the file. Check your connection and try again.";
      }
      if (problem && mail) {
        setTaken((t) => t.filter((id) => id !== mail.id));
        if (problem.includes("already reading")) problem = null;
        router.refresh();
      }
      setWaiting((ws) => problem ? ws.map((w) => w.key === key ? { ...w, error: problem } : w) : ws.filter((w) => w.key !== key));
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

  async function discard(file: Emailed) {
    if (!window.confirm(`Discard ${file.filename}? This cannot be undone.`)) return;
    setTaken((t) => [...t, file.id]);
    try {
      await discardInbound(file.id);
    } catch {
      setTaken((t) => t.filter((id) => id !== file.id));
      setMessage("Couldn’t discard the attachment. Refresh and try again.");
    }
  }

  function edit(line: ReviewLine, patch: Partial<ReviewLine>) {
    setChanges((prev) => new Map(prev).set(line.draftId, { ...line, error: null, ...patch }));
  }

  async function remove(line: ReviewLine) {
    if (!window.confirm(`Discard this draft from ${line.filename}? This cannot be undone.`)) return;
    setBusy(true);
    edit(line, { state: "removing" });
    try {
      await dropDraft(line.draftId);
      setChanges((prev) => new Map(prev).set(line.draftId, null));
      if (line.inboundId) setTaken((ids) => [...ids, line.inboundId!]);
      setExpanded(null);
    } catch {
      edit(line, { state: "ready", error: "Couldn’t discard the draft. Refresh and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function approve(checks: ReturnType<typeof checkLine>[], reason = "") {
    setBusy(true);
    for (const { line, flags, blocker } of checks) {
      if (blocker || (flags.length && !reason)) continue;
      edit(line, { state: "saving" });
      const fd = new FormData();
      for (const k of ["storedName", "filename", "vendor", "invoiceNumber", "date", "amount", "description", "trade", "attachTo", "vendorPhone", "vendorEmail", "vendorAddress"] as const) fd.set(k, line[k]);
      fd.set("items", JSON.stringify(line.items));
      fd.set("draftId", line.draftId);
      fd.set("kind", line.kind ?? "unknown");
      fd.set("scope", line.scope ?? "unknown");
      fd.set("approved", "1");
      fd.set("reviewFlags", JSON.stringify(flags));
      if (flags.length) fd.set("reviewReason", reason);
      if (line.newOrder) fd.set("newOrder", "1");
      if (line.inBooks) fd.set("inBooks", "1");
      try {
        const result = await saveBill(fd);
        if ("error" in result) {
          edit(line, { state: "ready", error: result.error });
          setExpanded(line.draftId);
          break;
        }
        edit(line, { state: "saved", saved: result });
        setExpanded(null);
      } catch {
        edit(line, { state: "ready", error: "Couldn’t confirm the save. Refresh before trying again." });
        setExpanded(line.draftId);
        break;
      }
    }
    setBusy(false);
  }

  const checks = lines.map((line) => checkLine(line, targets.find((t) => t.id === line.attachTo)));
  const pending = checks.filter(({ line }) => line.state !== "saved");
  const ready = pending.length;
  const active = expanded ?? pending[0]?.line.draftId;
  // Only directly uploaded, fully classified invoices without warnings can be
  // approved in a batch. Never batch emailed files or ambiguous job matches.
  const batch = pending.filter(({ line, blocker, flags }) =>
    line.state === "ready" && !line.inboundId && line.kind === "invoice" && line.scope !== "unknown" &&
    !flags.length && !blocker && !line.unsure.length && !line.error && !line.message &&
    !pending.some((c) => c.line !== line && line.attachTo && line.attachTo === c.line.attachTo),
  );

  return (
    <div className="min-w-0 space-y-4">
      <datalist id="vendor-names">{vendors.map((v) => <option key={v} value={v} />)}</datalist>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">For review · {ready}</h2>
          <span data-kept role="status" className="text-xs text-slate-600">
            {saveError ? "Some draft edits could not be saved. Check your connection." : keeping ? "Keeping your changes…" : ready ? "Edits save as drafts until you approve." : "PDF or photo · 15 MB per file"}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryButtonClass} disabled={unsaved} onClick={() => router.refresh()}>Refresh</button>
          <input ref={input} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={onFiles} className="hidden" aria-label="Invoice files" />
          <button type="button" onClick={() => input.current?.click()} className={buttonClass}>
            <Icon name="plus" className="size-4" /> Upload files
          </button>
        </div>
      </div>
      {!ai && <p className="text-sm text-slate-600">Automatic reading is off. Check the attachment and enter its details here.</p>}
      {message && <p role="alert" className="text-sm text-red-800">{message}</p>}
      {inbox.length > 0 && (
        <section data-emailed className="rounded-xl border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">Incoming email · {inbox.length}</h2>
            {inbox.length > 1 && <button type="button" data-check-all onClick={() => check(inbox)} className={secondaryButtonClass}>Check all</button>}
          </div>
          <ul className="mt-2 divide-y divide-slate-100">
            {inbox.map((f) => (
              <li key={f.id} data-emailed-file className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <a href={`/invoices/inbound/${f.id}`} target="_blank" rel="noreferrer" className="block truncate font-medium text-brand hover:underline">
                    {f.filename}
                  </a>
                  <span className="block truncate text-xs text-slate-500">{[f.from, f.subject, f.received].filter(Boolean).join(" · ")}</span>
                </span>
                <button type="button" onClick={() => check([f])} className="min-h-11 font-medium text-brand hover:underline">Check</button>
                <button type="button" onClick={() => discard(f)} className="min-h-11 font-medium text-red-700 hover:underline">Discard</button>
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
                <span className="font-medium">{w.filename}</span> · {w.error ?? (i === waiting.findIndex((x) => !x.error) ? (ai ? "reading…" : "opening…") : "waiting")}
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
      {!ready && !inbox.length && !reading && (
        <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center">
          <Icon name="check" className="mx-auto mb-2 size-6 text-brand" />
          <p className="font-semibold">No drafts waiting</p>
          <p className="mt-1 text-sm text-slate-600">Upload invoices or quotes here. You can add up to 100 files at a time.</p>
        </div>
      )}
      {checks.map((entry) => {
        const { line } = entry;
        return (
          <InvoiceReview
            key={line.draftId} check={entry} targets={targets} trades={trades} assets={assets} rooms={rooms}
            busy={busy} expanded={active === line.draftId}
            onToggle={() => setExpanded(active === line.draftId ? "" : line.draftId)}
            onEdit={(patch) => { setExpanded(line.draftId); edit(line, patch); }}
            onRemove={() => void remove(line)}
            onApprove={(reason) => void approve([entry], reason)}
          />
        );
      })}
      {batch.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm text-slate-600">Only uploaded invoices without flags are included. Review emails and quotes separately.</p>
          <button type="button" disabled={busy} onClick={() => {
            if (window.confirm(`Approve and record these ${batch.length} uploaded invoices? No payment will be sent.`)) void approve(batch);
          }} className={buttonClass}>
            Approve {batch.length} uploads
          </button>
        </div>
      )}
    </div>
  );
}
