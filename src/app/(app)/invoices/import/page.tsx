import { importInvoices } from "@/app/actions/invoices";
import { ActionForm, Submit } from "@/components/action-form";
import { fileInputClass } from "@/components/documents-card";
import { Card, Field, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { toCsv } from "@/lib/csv";

export const metadata = { title: "Import past invoices" };

const TEMPLATE = toCsv([
  ["Date", "Vendor", "Description", "Amount", "Trade", "Location", "Asset", "Invoice number"],
  ["2026-03-14", "Reliable Air", "Replaced capacitor on rooftop unit 3", "385.00", "HVAC", "Main Building", "", "10482"],
  ["5/2/2026", "Valley Plumbing", "Cleared kitchen floor drain", "240", "Plumbing", "", "", ""],
]);

export default async function ImportInvoices() {
  await requireAdmin();
  return (
    <>
      <PageHeader
        title="Import past invoices"
        subtitle="Load a year or two of old bills so price guidance works from day one."
        back={{ href: "/invoices", label: "Invoices" }}
      />
      <Card className="space-y-4 p-5">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}
              download="invoice-import-template.csv"
              className="font-medium text-brand hover:underline"
            >
              Download the template
            </a>{" "}
            and open it in Excel or Google Sheets.
          </li>
          <li>
            Fill in one row per invoice. <strong>Date</strong>, <strong>Description</strong> and <strong>Amount</strong> are
            required; the rest help matching.
          </li>
          <li>Save it as CSV and upload it here.</li>
        </ol>
        <p className="text-sm text-slate-500">
          Each row becomes a finished work order. Vendors that aren&apos;t in the system yet are added. Rows already imported are
          left out, so it&apos;s safe to upload the same file twice.
        </p>
        <ActionForm action={importInvoices} className="space-y-4">
          <Field label="Spreadsheet (CSV)">
            <input name="file" type="file" accept=".csv,text/csv" required className={fileInputClass} />
          </Field>
          <label className="flex items-center gap-2 text-sm"><input name="confirmedInBooks" value="yes" type="checkbox" required />These past invoices are already in accounting. Exclude them from export.</label>
          <Submit>Import</Submit>
        </ActionForm>
      </Card>
    </>
  );
}
