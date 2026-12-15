import Link from "next/link";
import { markExported } from "@/app/actions/invoices";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Empty, PageHeader, Tag, buttonClass, secondaryButtonClass } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { waitingCount } from "@/lib/inbound";
import { listInvoices } from "@/lib/invoices";
import { dollars } from "@/lib/money";

export const metadata = { title: "Invoices" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { org, user } = await requireTab("invoices");
  const all = (await searchParams).show === "all";
  const rows = await listInvoices(org.id, !all);
  const emailed = user.role === "admin" ? await waitingCount(org.id) : 0;
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const tab = (on: boolean) =>
    `rounded-full px-3 py-1.5 text-sm font-semibold ${on ? "bg-brand text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`;

  return (
    <>
      <PageHeader
        title="Invoices"
        subtitle="Every bill recorded on a work order. Download them as a spreadsheet for your accounting software."
        action={
          user.role === "admin" && (
            <div className="flex flex-wrap gap-2">
              <Link href="/invoices/upload" className={buttonClass}>
                Upload invoices
              </Link>
              <Link href="/invoices/import" className={secondaryButtonClass}>
                Import from a spreadsheet
              </Link>
            </div>
          )
        }
      />
      {emailed > 0 && (
        <Link href="/invoices/upload" data-emailed-waiting className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm font-medium text-sky-950 hover:bg-sky-100">
          <span>
            {emailed} file{emailed === 1 ? "" : "s"} came in by email and {emailed === 1 ? "is" : "are"} waiting to be checked.
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href="/invoices" className={tab(!all)}>Not yet sent to accounting</Link>
        <Link href="/invoices?show=all" className={tab(all)}>All</Link>
      </div>
      {rows.length === 0 ? (
        <Empty title={all ? "No invoices yet" : "Nothing waiting"}>
          {all
            ? "Invoices appear here when a vendor bills a job or you add one to a work order."
            : "Every invoice has been sent to accounting."}
        </Empty>
      ) : (
        <>
          <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-sm text-slate-600">
              <span className="text-xl font-bold text-slate-900">{dollars(Math.round(total * 100))}</span> across {rows.length}{" "}
              invoice{rows.length === 1 ? "" : "s"}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a href={`/invoices/export${all ? "?show=all" : ""}`} className={buttonClass}>
                Download spreadsheet
              </a>
              {!all && user.role === "admin" && (
                <ActionForm action={markExported}>
                  <Submit variant="secondary" confirm="Mark all of these as sent to accounting? They'll move out of this list.">
                    Mark as sent
                  </Submit>
                </ActionForm>
              )}
            </div>
          </Card>
          <Card className="divide-y divide-slate-100 overflow-hidden">
            {rows.map((r) => (
              <div key={r.id} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50">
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
                    all && r.exported && <Tag>Sent</Tag>
                  )}
                  {r.file ? (
                    <a href={`/docs/${r.file.id}`} target="_blank" rel="noreferrer" title={r.file.filename} className="mt-0.5 block text-sm font-medium text-brand hover:underline">
                      View file
                    </a>
                  ) : (
                    <p className="mt-0.5 text-xs text-slate-400">No file</p>
                  )}
                </div>
              </div>
            ))}
          </Card>
        </>
      )}
    </>
  );
}
