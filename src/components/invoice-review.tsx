"use client";

import Link from "next/link";
import { useState } from "react";
import type { BillRow } from "@/app/actions/invoice-upload";
import type { BillTarget } from "@/lib/invoices";
import { reviewBill } from "@/lib/bill-review";
import { dollars } from "@/lib/money";
import { Items } from "./bill-items";
import { GroupLabel } from "./nested-list";
import type { RoomChoice } from "./room-picker";
import { Field, buttonClass, inputClass } from "./ui";
import type { Unit } from "./unit-picker";

export type ReviewLine = BillRow & {
  draftId: string;
  storedName: string;
  filename: string;
  message: string | null;
  inboundId?: string | null;
  sender?: string | null;
  received?: string | null;
  state: "ready" | "saving" | "saved" | "removing";
  error: string | null;
  saved?: { id: string; number: number };
  // Decisions live only in this review session, never in an auto-saved draft.
  newOrder?: boolean;
  inBooks?: boolean;
};

export function checkLine(line: ReviewLine, target?: BillTarget) {
  const { flags, notes } = reviewBill(line, target);
  const amount = line.amount.replace(/[$,\s]/g, "");
  const cents = amount && Number.isFinite(Number(amount)) ? Math.round(Number(amount) * 100) : null;
  const quote = line.kind === "quote";
  let blocker = "";
  if (!quote && line.kind !== "invoice") blocker = "Identify this file as an invoice or a quote.";
  else if (cents === null || cents < 0) blocker = "Enter the total shown on the file.";
  else if (!quote && !line.date) blocker = "Enter the invoice date.";
  else if (line.attachTo && !target) blocker = "This work order is no longer available. Choose another.";
  else if (!quote && target?.billed) blocker = "Choose an order without a bill. This invoice cannot replace a saved one.";
  else if (!target && (quote || !line.newOrder)) blocker = "Select a work order.";
  else if (!target && !line.description.trim()) blocker = "Describe the work for the new order.";
  return { line, target, flags, notes, cents, quote, blocker };
}

const reasons = [
  "Costs were unknown or incomplete",
  "The scope of work changed",
  "I verified the difference",
  "I confirmed this is a separate invoice",
  "Other",
];

type Props = {
  check: ReturnType<typeof checkLine>;
  targets: BillTarget[];
  trades: readonly string[];
  assets: Unit[];
  rooms: RoomChoice[];
  expanded: boolean;
  busy: boolean;
  onToggle: () => void;
  onEdit: (patch: Partial<ReviewLine>) => void;
  onRemove: () => void;
  onApprove: (reason: string) => void;
};

export function InvoiceReview({ check, targets, trades, assets, rooms, expanded, busy, onToggle, onEdit, onRemove, onApprove }: Props) {
  const { line: l, target, flags, notes, cents, quote, blocker } = check;
  const [decision, setDecision] = useState({ findings: "", reason: "", note: "" });
  const findings = JSON.stringify(flags);
  const choice = decision.findings === findings ? decision.reason : "";
  const reason = choice === "Other" ? decision.note.trim() : choice;
  const edit = (patch: Partial<ReviewLine>) => {
    setDecision({ findings: "", reason: "", note: "" });
    onEdit(patch);
  };
  const amount = cents !== null ? dollars(cents) : "No total";
  const kind = quote ? "Quote" : l.kind === "invoice" ? "Invoice" : "Check type";
  const reference = target ? "#" + target.number : l.newOrder ? "New order" : "Needs match";
  const flagged = flags.length > 0 || l.unsure.length > 0;
  if (l.saved) {
    return (
      <Link href={`/work-orders/${l.saved.id}`} data-line className="block rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
        <strong>{quote ? "Quote filed" : "Invoice recorded"} on #{l.saved.number}</strong> · {amount} · {l.vendor || l.filename}
      </Link>
    );
  }

  return (
    <section data-line data-review-kind={l.kind} className="st-tree min-w-0 [overflow-wrap:anywhere]">
      <button type="button" className="st-toggle" aria-expanded={expanded} onClick={onToggle}>
        <GroupLabel
          icon={flagged || l.error ? "flag" : quote ? "work" : "expenses"}
          title={<span className="line-clamp-1">{l.vendor || l.filename}</span>}
          summary={[kind, reference, l.inboundId && "Email"].filter(Boolean).join(" · ")}
          action={
            <span className="block text-right text-base font-semibold tabular-nums">
              {amount}
              {(l.error || flagged) && (
                <span className="block text-xs font-semibold text-amber-800">
                  {l.error ? "Check again" : flags.length ? `${flags.length} flag${flags.length === 1 ? "" : "s"}` : "Double-check"}
                </span>
              )}
            </span>
          }
        />
      </button>
      {expanded && (
        <fieldset disabled={busy || l.state !== "ready"} className="st-contents min-w-0 space-y-3 p-3 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
            <a href={`/invoices/draft/${l.draftId}`} target="_blank" rel="noreferrer" className="font-semibold text-brand underline underline-offset-2">
              {l.filename}
            </a>
            {l.inboundId && <p className="text-xs text-slate-600">{[l.sender, l.subject, l.received].filter(Boolean).join(" · ")}</p>}
          </div>
          {l.message && <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">{l.message}</p>}
          <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-[1fr_1.3fr_2fr]">
            <Field label="Document" className="min-w-0">
              <select value={l.kind ?? "unknown"} onChange={(e) => {
                const kind = e.target.value as BillRow["kind"];
                edit({ kind, newOrder: false, inBooks: false, reason: "", duplicate: kind === "quote" ? null : l.duplicate });
              }} className={inputClass}>
                <option value="unknown">Choose type</option>
                <option value="invoice">Invoice</option>
                <option value="quote">Quote</option>
              </select>
            </Field>
            <Field label="Scope" className="min-w-0">
              <select value={l.scope ?? "unknown"} onChange={(e) => edit({ scope: e.target.value as BillRow["scope"] })} className={inputClass}>
                <option value="unknown">Unspecified</option>
                <option value="service">Service call</option>
                <option value="work">Job or repair</option>
              </select>
            </Field>
            <Field label="Work order" className="col-span-2 min-w-0 lg:col-span-1">
              <select className={inputClass} value={l.newOrder ? "new" : l.attachTo} onChange={(e) => {
                const id = e.target.value;
                edit({ newOrder: id === "new", attachTo: id === "new" ? "" : id, reason: "", inBooks: false });
              }}>
                <option value="">Select a work order</option>
                {l.attachTo && !target && <option value={l.attachTo} disabled>Unavailable work order</option>}
                {l.kind === "invoice" && <option value="new">Create a new finished work order</option>}
                {targets.filter((t) => quote || !t.billed || t.id === l.attachTo).map((t) => (
                  <option key={t.id} value={t.id}>
                    #{t.number} {t.title.slice(0, 65)}{t.location && ` · ${t.location}`}{t.vendorName && ` · ${t.vendorName}`}{t.billed && " · Billed"}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {(l.reason || target) && (
            <p className="text-sm text-slate-600">
              {target && <Link className="font-semibold text-brand hover:underline" href={`/work-orders/${target.id}`}>#{target.number} {target.title}</Link>}
              {l.reason && <span>{target && " · "}{l.reason}</span>}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 max-[375px]:grid-cols-1 sm:grid-cols-4 [&>label]:min-w-0">
            <Field label="Vendor">
              <input value={l.vendor} onChange={(e) => edit({ vendor: e.target.value, reason: "" })} list="vendor-names" maxLength={120} className={inputClass} />
            </Field>
            <Field label={quote ? "Quote number" : "Invoice number"}>
              <input value={l.invoiceNumber} onChange={(e) => edit({ invoiceNumber: e.target.value })} maxLength={60} className={inputClass} />
            </Field>
            <Field label={quote ? "Quote date" : "Invoice date"}>
              <input type="date" value={l.date} onChange={(e) => edit({ date: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Amount ($)">
              <input value={l.amount} onChange={(e) => edit({ amount: e.target.value })} inputMode="decimal" placeholder="385.00" className={inputClass} />
            </Field>
          </div>
          {l.newOrder ? (
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
              <Field label="What it was for">
                <input value={l.description} onChange={(e) => edit({ description: e.target.value })} maxLength={200} className={inputClass} />
              </Field>
              <Field label="Trade">
                <select value={l.trade} onChange={(e) => edit({ trade: e.target.value })} className={inputClass}>
                  <option value="">Not set</option>
                  {trades.map((c) => <option key={c}>{c}</option>)}
                </select>
              </Field>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" checked={l.inBooks ?? false} onChange={(e) => edit({ inBooks: e.target.checked })} className="size-4 shrink-0" />
                Already in accounting. Leave this invoice out of the next export.
              </label>
            </div>
          ) : l.description && <p className="text-sm text-slate-600">{l.description}</p>}
          <Items items={l.items} total={l.amount} assets={assets} rooms={rooms} open={false} onChange={(items) => edit({ items })} />
          {notes.length > 0 && <p className="text-sm text-slate-600">{notes.join(" ")}</p>}
          {flagged && (
            <div data-bill-findings className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              <p className="font-semibold">{flags.length ? "Review differences" : "Double-check the file"}</p>
              <ul className="ml-4 list-disc space-y-1">
                {[...flags, ...l.unsure].map((text, i) => <li key={i}>{text}</li>)}
              </ul>
              {flags.length > 0 && (
                <>
                  <Field label={flags.length === 1 ? "Reason to dismiss this flag" : "Reason to dismiss these flags"}>
                    <select value={choice} className={inputClass} onChange={(e) => setDecision({ findings, reason: e.target.value, note: "" })}>
                      <option value="">Choose a reason</option>
                      {reasons.map((r) => <option key={r}>{r}</option>)}
                    </select>
                  </Field>
                  {choice === "Other" && (
                    <Field label="Reason">
                      <input value={decision.note} maxLength={240} onChange={(e) => setDecision({ ...decision, note: e.target.value })} className={inputClass} />
                    </Field>
                  )}
                  <p className="text-xs">Your reason will be recorded with this document.</p>
                </>
              )}
            </div>
          )}
          {l.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-medium text-red-800">{l.error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
            <p className="min-w-0 flex-1 basis-52 text-sm text-slate-600">
              {blocker || (quote ? "Save this quote for comparison only." : l.newOrder
                ? "Creates a finished work order and records the invoice. No payment is sent."
                : "Records the invoice only. No payment or work authorization is sent.")}
            </p>
            <div className="flex w-full items-center justify-between gap-3 sm:w-auto">
              <button type="button" onClick={onRemove} className="min-h-11 px-1 text-sm font-semibold text-red-700 hover:underline">
                {l.state === "removing" ? "Removing…" : "Discard"}
              </button>
              <button type="button" disabled={!!blocker || (flags.length > 0 && !reason)} onClick={() => onApprove(reason)} className={buttonClass}>
                {l.state === "saving" ? "Saving…" : quote ? "File quote" : l.newOrder ? "Approve & create order" : "Approve invoice"}
              </button>
            </div>
          </div>
        </fieldset>
      )}
    </section>
  );
}
