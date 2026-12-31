import { AwaitingInvoices } from "@/components/awaiting-invoices";
import { and, eq, isNull, isNotNull } from "drizzle-orm";
import Form from "next/form";
import Link from "next/link";
import { getDb, schema } from "@/db";
import { invoiceKey, previewKey, recentDownloads, statusOf } from "@/lib/invoice-export";
import { InvoiceExport, PreviousDownloads } from "@/components/invoice-export";
import { setAccounting } from "@/app/actions/invoices";
import { ActionForm, Submit } from "@/components/action-form";
import { Icon } from "@/components/icon";
import { Card, Empty, Field, PageHeader, Tag, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { INVOICE_SORTS, NO_VENDOR, filterInvoices, filterQuery, isFiltered, readFilter } from "@/lib/invoice-filter";
import { requireTab } from "@/lib/auth";
import { formatDate, todayIn } from "@/lib/dates";
import { waitingCount } from "@/lib/inbound";
import { listInvoices } from "@/lib/invoices";
import { dollars } from "@/lib/money";

export const metadata = { title: "Invoices" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ show?: string; type?: string; vendor?: string; from?: string; to?: string; sort?: string }> }) {
  const session = await requireTab("invoices");
  const { org, user } = session;
  const sp = await searchParams;
  const all = sp.show === "all";
  const review = sp.show === "review";
  const show = all ? "all" : review ? "review" : "";
  const downloads = !all && !review ? await recentDownloads(session) : [];
  const w = schema.workOrders;
  const unconfirmed = await (await getDb()).$count(w,and(eq(w.orgId,org.id),isNotNull(w.invoiceAmount),isNull(w.invoiceExportedAt),isNull(w.invoiceAccounting)));
  const everything = await listInvoices(org.id, review ? "review" : !all);
  const filter = readFilter(sp);
  const filtered = isFiltered(filter);
  const rows = filterInvoices(everything, filter);
  const types = [...new Set(everything.map((r) => r.category).filter((c): c is string => !!c))].sort();
  const vendorNames = [...new Set(everything.map((r) => r.vendor).filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));
  const emailed = user.role === "admin" ? await waitingCount(org.id) : 0;
  const waitingDrafts = user.role === "admin" ? await (await getDb()).$count(schema.billDrafts, eq(schema.billDrafts.orgId, org.id)) : 0;
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const tab = (on: boolean) =>
    `rounded-full px-3 py-1.5 text-sm font-semibold ${on ? "bg-brand text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`;

  return (
    <>
      <PageHeader
        title="Invoices"
        action={
          user.role === "admin" && (
            <div className="flex flex-wrap gap-2">
              <Link href="/invoices/upload" data-add-invoices className={buttonClass}>
                <Icon name="inbox" /> Invoice inbox
              </Link>
            </div>
          )
        }
      />
      {user.role === "admin" && (
        <Link href="/invoices/upload" data-drafts-waiting={waitingDrafts || undefined} data-emailed-waiting={emailed || undefined}
          className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm hover:bg-brand-soft">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {waitingDrafts > 0 && <strong className="text-brand">{waitingDrafts} ready for review</strong>}
            {emailed > 0 && <span>{emailed} incoming email attachment{emailed === 1 ? "" : "s"}</span>}
            {!waitingDrafts && !emailed && <span>Add invoices and quotes by email or upload</span>}
          </span>
          <Icon name="down" className="size-4 -rotate-90 text-brand" />
        </Link>
      )}
      {user.role === "admin" && <AwaitingInvoices orgId={org.id} zone={org.timezone} />}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={`/invoices${filterQuery(filter)}`} className={tab(!all && !review)}>Next export</Link>
        <Link href={`/invoices${filterQuery(filter,{ show:"review" })}`} className={tab(review)}>Needs review · {unconfirmed}</Link>
        <Link href={`/invoices${filterQuery(filter, { show: "all" })}`} className={tab(all)}>All invoices</Link>
      </div>
      <p className="mb-3 text-sm text-slate-600">
        {all ? "History includes previously sent and excluded invoices. Use Next export for accounting." :
          review ? "Confirm which invoices are already in accounting. These are on hold until reviewed." :
          "Only invoices confirmed as missing from accounting are included. Downloading does not mark them as sent."}
      </p>
      <PreviousDownloads downloads={downloads} />
      <section data-invoice-filters aria-labelledby="invoice-filters" className="mb-4">
        <h2 id="invoice-filters" className="py-2 text-sm font-semibold text-brand">Filter and sort{filtered ? " · Filters applied" : ""}</h2>
        <Form action="/invoices" replace key={JSON.stringify(sp)} className="grid grid-cols-2 items-end gap-3 max-[360px]:grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto_minmax(0,1fr)_auto] [&>label]:min-w-0 [&_input]:min-w-0" role="search">
          {show && <input type="hidden" name="show" value={show} />}
          <Field label="Type">
            <select name="type" defaultValue={filter.type} className={inputClass}>
              <option value="">All types</option>
              {types.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="Vendor">
            <select name="vendor" defaultValue={filter.vendor} className={inputClass}>
              <option value="">All vendors</option>
              {vendorNames.map((v) => (
                <option key={v}>{v}</option>
              ))}
              <option value={NO_VENDOR}>No vendor</option>
            </select>
          </Field>
          <Field label="From">
            <input type="date" name="from" defaultValue={filter.from} className={inputClass} />
          </Field>
          <Field label="To">
            <input type="date" name="to" defaultValue={filter.to} className={inputClass} />
          </Field>
          <Field label="Sort by">
            <select name="sort" defaultValue={filter.sort} className={inputClass}>
              {INVOICE_SORTS.map((o) => (
                <option key={o.key} value={o.key}>{o.label}</option>
              ))}
            </select>
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={secondaryButtonClass}>Show</button>
            {(filtered || filter.sort) && (
              <Link href={show ? "/invoices?show="+show : "/invoices"} className="text-sm font-medium text-brand hover:underline">Clear</Link>
            )}
          </div>
        </Form>
      </section>
      {rows.length === 0 ? (
        <Empty title={filtered ? "No matches" : all ? "No invoices yet" : review ? "No accounting decisions waiting" : "Nothing to export"}>
          {filtered
            ? "No invoices match those filters. Change them or clear them."
            : all
            ? "Invoices appear here when a vendor bills a job or you add one to a work order."
            : waitingDrafts || emailed
            ? "Review incoming documents in the invoice inbox."
            : unconfirmed && !review ? "Open Needs review to confirm accounting status." : "No other invoices are waiting here."}
        </Empty>
      ) : (
        <>
          <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-sm text-slate-600">
              <span className="text-xl font-bold text-slate-900">{dollars(Math.round(total * 100))}</span> across {rows.length}{" "}
              invoice{rows.length === 1 ? "" : "s"}
              {filtered && everything.length !== rows.length && ` (of ${everything.length})`}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {!review && (all || user.role !== "admin" ? (
                <a href={`/invoices/export${filterQuery(filter, all ? { show: "all" } : {})}`} className={buttonClass}>
                  {all ? "Download history" : "Download spreadsheet"}
                </a>
              ) : <InvoiceExport preview={previewKey(rows)} query={filterQuery(filter)} today={todayIn(org.timezone)} />)}
            </div>
          </Card>
          <Card className="divide-y divide-slate-100 overflow-hidden">
            {rows.map((r) => (
              <div key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                <Link href={`/work-orders/${r.id}`} className="min-w-0 flex-1">
                  <p className="line-clamp-2 font-semibold text-slate-900 sm:line-clamp-1">
                    <span className="mr-1.5 font-mono text-sm font-normal text-slate-400">#{r.number}</span>
                    {r.title}
                  </p>
                  <p className="truncate text-sm text-slate-500">
                    {[r.vendor ?? "No vendor", formatDate(r.date), r.invoiceNumber && `Inv ${r.invoiceNumber}`, r.category]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </Link>
                <div className="shrink-0 text-right">
                  <p className="font-semibold text-slate-900">{dollars(Math.round(r.amount * 100))}</p>
                  {r.nte !== null && r.amount > r.nte ? (
                    <p className="text-xs font-semibold text-red-700">⚠ Over limit</p>
                  ) : (
                    null
                  )}
                  <Tag>{statusOf(r)}</Tag>
                  {r.file ? (
                    <a href={`/docs/${r.file.id}`} target="_blank" rel="noreferrer" title={r.file.filename} className="mt-0.5 block text-sm font-medium text-brand hover:underline">
                      View file
                    </a>
                  ) : (
                    <p className="mt-0.5 text-xs text-slate-400">No file</p>
                  )}
                </div>
                {user.role==="admin" && <details className="w-full text-sm" open={review}>
                  <summary className="font-semibold text-brand">{review ? "Already in accounting?" : "Change accounting status"}</summary>
                  <ActionForm action={setAccounting.bind(null,r.id,invoiceKey(r))} className="mt-2 flex flex-wrap gap-2">
                    <Submit variant="secondary" name="accounting" value="yes" confirm="Already in accounting? Exclude this invoice from the next export.">Yes · Exclude</Submit>
                    <Submit variant="secondary" name="accounting" value="no" confirm="Include this invoice in the next export? Confirm it has not already been entered.">No · Include</Submit>
                  </ActionForm>
                </details>}
              </div>
            ))}
          </Card>
        </>
      )}
    </>
  );
}
