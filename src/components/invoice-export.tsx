"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { downloadBatch, markExported } from "@/app/actions/invoices";
import { dollars } from "@/lib/money";
import { buttonClass, secondaryButtonClass } from "./ui";

type Batch = { id: string; cents: number; count: number };
export function InvoiceExport({ query, preview, today }: { query: string; preview: string; today: string }) {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    setMessage("");
    try {
      const result = await downloadBatch(query, preview);
      if (!result.csv || !result.id) {
        setMessage(result.error ?? "Refresh the list and try again.");
        return;
      }
      const url = URL.createObjectURL(new Blob([result.csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.download = `bills-${today}-${result.id.slice(0, 8)}.csv`;
      link.href = url;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setBatch({ id: result.id, cents: result.cents, count: result.count });
    } catch {
      setMessage("Download interrupted. No invoices were marked as sent.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex max-w-md flex-wrap items-center gap-2 text-sm">
      <button type="button" disabled={busy} onClick={download} className={buttonClass}>
        {busy ? "Working…" : "Download for accounting"}
      </button>
      {batch && <Receipt key={batch.id} batch={batch} />}
      {message && (
        <p role="status" className="w-full">
          {message}
        </p>
      )}
    </div>
  );
}

export function PreviousDownloads({ downloads }: { downloads: (Batch & { created: string })[] }) {
  if (!downloads.length) return null;
  return (
    <details className="mb-4 rounded-xl border border-slate-200 bg-white p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-brand">Previous downloads awaiting confirmation</summary>
      <p className="mt-2 text-slate-600">
        Up to five recent unconfirmed downloads. Match the export code with the end of the CSV filename.
      </p>
      {downloads.map((b) => (
        <Receipt key={b.id} batch={b} />
      ))}
    </details>
  );
}

function Receipt({ batch }: { batch: Batch & { created?: string } }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const router = useRouter();
  async function confirm() {
    if (
      !window.confirm(
        `Confirm you sent export ${batch.id.slice(0, 8)} (${batch.count} ${batch.count === 1 ? "invoice" : "invoices"}, ${dollars(batch.cents)}) to accounting? Only unchanged invoices in this download will be marked.`,
      )
    )
      return;
    setBusy(true);
    try {
      const result = await markExported(batch.id);
      setMessage(result?.ok ?? result?.error ?? "Refresh and check this batch.");
      if (result?.ok) {
        setDone(true);
        router.refresh();
      }
    } catch {
      setMessage("Couldn’t verify the confirmation. Retry this batch.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 w-full rounded-xl bg-slate-50 p-3">
      <p className="font-semibold">
        {batch.created && batch.created + " · "}Export {batch.id.slice(0, 8)} · {batch.count}{" "}
        {batch.count === 1 ? "invoice" : "invoices"} · {dollars(batch.cents)}
      </p>
      {!done && (
        <>
          <p className="my-2">After sending this file to accounting, confirm this download only.</p>
          <button type="button" className={secondaryButtonClass} disabled={busy} onClick={confirm}>
            Mark this download as sent
          </button>
        </>
      )}
      {message && (
        <p role="status" className="mt-1">
          {message}
        </p>
      )}
    </div>
  );
}
