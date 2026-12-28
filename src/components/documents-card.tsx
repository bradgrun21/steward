import { GroupSummary } from "@/components/nested-list";
import { addDocument, removeDocument } from "@/app/actions/documents";
import type { Document, InvoiceLine, WorkOrder } from "@/db/schema";
import { formatDate } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { ActionForm, Submit } from "./action-form";
import { InvoiceLinesEditor } from "./invoice-lines-editor";
import { Card, Field, inputClass } from "./ui";
import type { Unit } from "./unit-picker";
import type { RoomChoice } from "./room-picker";

const KIND_LABEL = { invoice: "Invoice", report: "Inspection report", other: "File" } as const;

export const fileInputClass =
  "block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200";

export function DocumentsCard({
  wo,
  docs,
  lines = [],
  needsReport,
  today,
  allUnits,
  allRooms,
  roomNames = {},
}: {
  wo: WorkOrder;
  docs: Document[];
  lines?: (InvoiceLine & { unit?: string | null; units?: { id: string; name: string; shareCents?: number | null }[] })[];
  needsReport: boolean;
  today: string;
  /** every unit, given when this person may change which units a line is for */
  allUnits?: Unit[];
  allRooms?: RoomChoice[];
  /** room id -> its name, for the rooms a line was for */
  roomNames?: Record<string, string>;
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
      {lines.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr className="border-b border-slate-200">
                <th className="py-1.5 pr-3 font-semibold">On the invoice</th>
                <th className="px-2 py-1.5 text-right font-semibold">Qty</th>
                <th className="px-2 py-1.5 text-right font-semibold">Each</th>
                <th className="py-1.5 pl-2 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((l) => (
                <tr key={l.id} className="align-top">
                  <td className="py-2 pr-3">
                    <span className="text-slate-900">{l.description}</span>
                    {l.unit && l.assetId && (
                      <a href={`/assets/${l.assetId}`} className="ml-2 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-900 hover:underline">
                        {l.unit}
                      </a>
                    )}
                    {l.units && l.units.length > 0 && (
                      <details className="mt-1 text-xs" data-line-units>
                        <GroupSummary compact icon="equipment" title="Split across units" count={l.units.length} />
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {l.units.map((u) => (
                            <a key={u.id} href={`/assets/${u.id}`} className="rounded-full bg-sky-50 px-2 py-0.5 font-medium text-sky-900 hover:underline">
                              {u.name}
                              {u.shareCents != null && <span className="ml-1 font-normal text-sky-800">{dollars(u.shareCents)}</span>}
                            </a>
                          ))}
                        </span>
                      </details>
                    )}
                    {l.roomIds.some((id) => roomNames[id]) && (
                      <span className="mt-1 flex flex-wrap gap-1.5 text-xs" data-line-rooms>
                        {l.roomIds
                          .filter((id) => roomNames[id])
                          .map((id) => (
                            <a key={id} href={`/locations/${id}`} className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-900 hover:underline">
                              {roomNames[id]}
                            </a>
                          ))}
                      </span>
                    )}
                    {l.detail && <span className="mt-0.5 block text-xs text-slate-500">{l.detail}</span>}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-slate-600">{l.quantity ?? ""}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-slate-600">{l.unitCents !== null ? dollars(l.unitCents) : ""}</td>
                  <td className="whitespace-nowrap py-2 pl-2 text-right font-medium tabular-nums text-slate-900">{l.amountCents !== null ? dollars(l.amountCents) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {allUnits && wo.invoiceAmount !== null && (
        <InvoiceLinesEditor
          key={lines.map((l) => [l.id, l.description, l.amountCents, l.assetId, ...l.roomIds, ...(l.units ?? []).flatMap((u) => [u.id, u.shareCents])].join()).join("|") + wo.invoiceCents}
          workOrderId={wo.id}
          total={((wo.invoiceCents ?? wo.invoiceAmount * 100) / 100).toFixed(2)}
          units={allUnits}
          rooms={allRooms}
          initial={lines.map((l) => {
            const ids = l.units?.length ? l.units.map((u) => u.id) : l.assetId ? [l.assetId] : [];
            const money = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2));
            // an even split needs no amounts of its own
            const each = l.units?.length && l.amountCents !== null ? Math.floor(l.amountCents / l.units.length) : null;
            const uneven = !!l.units?.some((u) => u.shareCents != null && each !== null && Math.abs(u.shareCents - each) > 1);
            return {
              id: l.id,
              description: l.description,
              detail: l.detail ?? "",
              quantity: l.quantity === null ? "" : String(l.quantity),
              unit: money(l.unitCents),
              amount: money(l.amountCents),
              assetId: ids.length === 1 ? ids[0] : "",
              assetIds: ids,
              roomIds: l.roomIds,
              unitName: "",
              shares: uneven ? Object.fromEntries(l.units!.map((u) => [u.id, money(u.shareCents ?? 0)])) : undefined,
            };
          })}
        />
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
                  {d.quoteCents != null
                    ? `${d.quoteScope === "service" ? "Service quote" : d.quoteScope === "work" ? "Work quote" : "Quote"} · ${dollars(d.quoteCents)} · Reference only`
                    : KIND_LABEL[d.kind]}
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
        <GroupSummary compact icon="expenses" title="Add an invoice or file" />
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
