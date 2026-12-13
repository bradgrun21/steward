import { addDocument, removeDocument } from "@/app/actions/documents";
import type { Document, WorkOrder } from "@/db/schema";
import { formatDate } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { ActionForm, Submit } from "./action-form";
import { Card, Field, inputClass } from "./ui";

const KIND_LABEL = { invoice: "Invoice", report: "Inspection report", other: "File" } as const;

export const fileInputClass =
  "block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200";

export function DocumentsCard({
  wo,
  docs,
  needsReport,
  today,
}: {
  wo: WorkOrder;
  docs: Document[];
  needsReport: boolean;
  today: string;
}) {
  const hasReport = docs.some((d) => d.kind === "report");
  return (
    <Card className="p-5">
      <h2 className="font-semibold text-slate-900">Invoice &amp; documents</h2>
      {wo.invoiceAmount !== null && (
        <p className="mt-2 text-sm text-slate-700">
          <span className="text-lg font-bold text-slate-900">{dollars(wo.invoiceCents ?? wo.invoiceAmount * 100)}</span>
          {wo.invoiceNumber && <> · Invoice {wo.invoiceNumber}</>}
          {wo.invoiceDate && <> · {formatDate(wo.invoiceDate)}</>}
          {wo.nte !== null && wo.invoiceAmount > wo.nte && (
            <span className="mt-1 block font-semibold text-red-700">
              ⚠ Over the ${wo.nte.toLocaleString("en-US")} limit
            </span>
          )}
        </p>
      )}
      {needsReport && !hasReport && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
          ⚠ This inspection can&apos;t be marked done until the report is attached.
        </p>
      )}
      {docs.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100">
          {docs.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2">
              <a href={`/docs/${d.id}`} target="_blank" rel="noreferrer" className="min-w-0 text-sm">
                <span className="block truncate font-medium text-brand hover:underline">{d.filename}</span>
                <span className="block text-xs text-slate-500">
                  {KIND_LABEL[d.kind]}
                  {d.byVendor && " · from vendor"}
                </span>
              </a>
              <ActionForm action={removeDocument.bind(null, d.id)}>
                <Submit variant="link-danger" confirm={`Remove ${d.filename}?`}>Remove</Submit>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      <details className="mt-3" open={docs.length === 0 && (needsReport || wo.vendorStatus === "completed")}>
        <summary className="cursor-pointer text-sm font-medium text-brand">Add an invoice or file</summary>
        <ActionForm key={docs.length + "|" + wo.invoiceAmount} action={addDocument.bind(null, wo.id)} className="mt-3 space-y-3">
          <Field label="What is it?">
            <select name="kind" defaultValue={needsReport && !hasReport ? "report" : "invoice"} className={inputClass}>
              <option value="invoice">Invoice</option>
              <option value="report">Inspection report</option>
              <option value="other">Other file</option>
            </select>
          </Field>
          <Field label="File" hint="PDF or a photo, up to 15 MB.">
            <input name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className={fileInputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Invoice total ($)">
              <input name="amount" inputMode="decimal" defaultValue={wo.invoiceCents !== null ? (wo.invoiceCents / 100).toFixed(2) : (wo.invoiceAmount ?? "")} className={inputClass} />
            </Field>
            <Field label="Invoice number">
              <input name="invoiceNumber" maxLength={60} defaultValue={wo.invoiceNumber ?? ""} className={inputClass} />
            </Field>
          </div>
          <Field label="Invoice date">
            <input name="invoiceDate" type="date" max={today} defaultValue={wo.invoiceDate ?? ""} className={inputClass} />
          </Field>
          <p className="text-xs text-slate-500">The invoice boxes are only used when you choose Invoice.</p>
          <Submit variant="secondary">Save</Submit>
        </ActionForm>
      </details>
    </Card>
  );
}
