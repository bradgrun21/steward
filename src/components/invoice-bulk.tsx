"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { discardInbound, dropDraft, readBills, readInbound, saveBill, type BillRow } from "@/app/actions/invoice-upload";
import { billLocation, duplicateEvidence, matchKey, restoreChoices } from "@/lib/bill-decisions";
import type { Activity } from "@/lib/invoice-activity";
import { InvoiceActivity } from "./invoice-activity";
import { useInvoiceEdits } from "./use-invoice-edits";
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
  revision: number;
  storedName: string;
  filename: string;
  message: string | null;
  inboundId: string | null;
  sender?: string | null;
  received?: string | null;
  row: BillRow;
};

export type Emailed = { id: string; filename: string; from: string | null; subject: string | null; received: string };
type Waiting = { key: number; filename: string; error: string | null };

let nextKey = 1;

function fromDraft({ row, id, ...meta }: Draft): ReviewLine {
  return {
    ...row, kind: row.kind ?? "unknown", scope: row.scope ?? "unknown", ...meta, draftId: id,
    state: "ready", error: null, ...restoreChoices(row), saved: undefined,
  };
}

/** Forwarded invoices and quotes use the same review as uploaded files.
 * A draft survives navigating away. An approval is never auto-saved. */
export function InvoiceBulk({
  orgId,activity,
  targets,
  vendors,
  assets,
  rooms = [],
  ai,
  trades = ASSET_CATEGORIES,
  emailed = [],
  drafts = [],
}: {
  orgId:string; activity:Activity;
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
      rows.set(id, sameDocument && fresh.revision >= line.revision ?
        { ...line, duplicate: fresh.duplicate, matches:fresh.matches } : line);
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

  const acknowledge = useCallback((sent:ReviewLine,saved:{revision:number;duplicate:string|null;matches?:BillRow["matches"]})=>{
    setChanges(current=>{
      const row=current.get(sent.draftId);
      if(!row)return current;
      const evidence=matchKey(sent)===matchKey(row) ? saved : {revision:saved.revision};
      return new Map(current).set(row.draftId,{...row,...evidence});
    });
  },[]);
  const {queueEdit,saving,error:saveError,savedAt,flush,conflict,reloadSaved}=useInvoiceEdits(acknowledge);
  const unsaved = reading > 0 || busy;
  const locked = busy || saving || !!saveError;
  function openDraft(id:string) {
    setExpanded(id);
    const target=document.getElementById("draft-"+id);
    if(target) target.scrollIntoView({block:"start",behavior:"smooth"});
    else router.refresh();
  }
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
                row, id, revision:row.revision ?? 0, storedName, filename, message, inboundId: mail?.id ?? null,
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

  function change(line:ReviewLine, patch:Partial<ReviewLine>) {
    const next={...line,error:null,...patch};
    if (matchKey(line)!==matchKey(next)) {next.matches=[];next.duplicate=null;}
    setExpanded(line.draftId);
    setChanges(prev=>new Map(prev).set(line.draftId,next));
    const locations = (row: ReviewLine) => JSON.stringify(row.items.map(i => [i.roomIds, i.assetId, i.assetIds]));
    const assign = patch.items && locations(next) !== locations(line);
    queueEdit(next, !!assign || ["accounting", "newOrder", "locationOverride", "attachTo", "kind", "scope", "trade"].some(k => k in patch));
  }

  async function remove(line: ReviewLine, use?: NonNullable<BillRow["matches"]>[number]) {
    if (!window.confirm(use ? "Dismiss this copy and open the existing invoice? Only this draft will be removed." :
      `Discard this draft from ${line.filename}? This cannot be undone.`)) return;
    setBusy(true);
    edit(line, { state: "removing" });
    try {
      const result = await dropDraft(line.draftId, line.revision, use ? { id: use.id, evidence: duplicateEvidence(line) } : undefined);
      if(result?.error) {edit(line,{state:"ready",error:result.error});return;}
      setChanges((prev) => new Map(prev).set(line.draftId, null));
      if (line.inboundId) setTaken((ids) => [...ids, line.inboundId!]);
      setExpanded(null);
      if(use?.order)router.push("/work-orders/"+use.id);
      else if(use)openDraft(use.id);
      router.refresh();
    } catch {
      edit(line, { state: "ready", error: "Couldn’t discard the draft. Refresh and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function approve(checks: ReturnType<typeof checkLine>[], reason = "", keepBoth=false) {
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
      fd.set("revision",String(line.revision));
      fd.set("accounting",line.accounting ?? "");
      fd.set("locationOverride",line.newOrder ? line.locationOverride ?? "" : "");
      fd.set("suggestedLocation",billLocation(line.items,unitPlaces).suggested);
      if (keepBoth) {
        fd.set("keepBoth","1");
        fd.set("duplicateEvidence",duplicateEvidence(line));
      }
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

  const unitPlaces=new Map(assets.map(a=>[a.id,a.locationId ?? null]));
  const checks = lines.map((line) => checkLine(line, targets.find((t) => t.id === line.attachTo),unitPlaces,rooms));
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
      <InvoiceActivity orgId={orgId} initial={activity} openDraft={openDraft}/>
      <datalist id="vendor-names">{vendors.map((v) => <option key={v} value={v} />)}</datalist>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">For review · {ready}</h2>
          <span data-kept role="status" className="text-xs text-slate-600">
            {saveError ? <span role="alert" className="text-red-800">{saveError} {conflict ?
              <button className="underline" type="button" onClick={reloadSaved}>Reload saved drafts</button> :
              <button className="underline" type="button" onClick={()=>void flush()}>Retry</button>}</span> :
              saving ? "Saving draft…" : ready ? savedAt ? "Draft saved · "+savedAt : "Edits save as drafts until you approve." : "PDF or photo · 15 MB per file"}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryButtonClass} disabled={unsaved || saving} onClick={() => router.refresh()}>Refresh</button>
          <input ref={input} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={onFiles} className="hidden" aria-label="Invoice files" />
          <button type="button" onClick={() => input.current?.click()} className={buttonClass}>
            <Icon name="plus" className="size-4" /> Upload files
          </button>
        </div>
      </div>
      {!ai && <p className="text-sm text-slate-600">Automatic reading is off. Check the attachment and enter its details here.</p>}
      {message && <p role="alert" className="text-sm text-red-800">{message}</p>}
      {inbox.length > 0 && (
        <details data-emailed className="rounded-xl border border-slate-200 bg-white p-3"><summary className="text-sm font-medium">Manage incoming attachments ({inbox.length})</summary>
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
        </details>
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
            busy={busy} locked={locked} expanded={active === line.draftId}
            onToggle={() => setExpanded(active === line.draftId ? "" : line.draftId)}
            onEdit={(patch) => change(line,patch)}
            onRemove={(use) => void remove(line,use)}
            onApprove={(reason,keep) => void approve([entry], reason,keep)}
          />
        );
      })}
      {batch.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm text-slate-600">Only uploaded invoices without flags are included. Review emails and quotes separately.</p>
          <button type="button" disabled={locked} onClick={() => {
            if (window.confirm(`Approve and record these ${batch.length} uploaded invoices? No payment will be sent.`)) void approve(batch);
          }} className={buttonClass}>
            Approve {batch.length} uploads
          </button>
        </div>
      )}
    </div>
  );
}
