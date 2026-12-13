import { importVendors } from "@/app/actions/vendor-contacts";
import { ActionForm, Submit } from "@/components/action-form";
import { fileInputClass } from "@/components/documents-card";
import { Card, Field, PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { toCsv } from "@/lib/csv";

export const metadata = { title: "Import vendors" };

const TEMPLATE = toCsv([
  ["Company", "Contact", "Email", "Phone", "Address", "Trade", "Notes"],
  ["Reliable Air", "Dana Ortiz", "dispatch@reliableair.example", "555-0110", "120 W Main St, Springfield", "HVAC", "After-hours line 555-0119"],
  ["Reliable Air", "Marcus Hill", "marcus@reliableair.example", "555-0142", "", "", "Owner. Call for anything over $2,000"],
  ["Valley Plumbing", "Pat Nguyen", "", "555-0177", "", "Plumbing", ""],
]);

export default async function ImportVendors() {
  await requireAdmin();
  return (
    <>
      <PageHeader title="Import vendors" subtitle="Load your vendor list and their contacts from a spreadsheet." back={{ href: "/vendors", label: "Vendors" }} />
      <Card className="space-y-4 p-5">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}
              download="vendor-import-template.csv"
              className="font-medium text-brand hover:underline"
            >
              Download the template
            </a>{" "}
            and open it in Excel or Google Sheets.
          </li>
          <li>
            Fill in one row per person. Only <strong>Company</strong> is required. For a company with several contacts, repeat the
            company name on each row.
          </li>
          <li>Save it as CSV and upload it here.</li>
        </ol>
        <p className="text-sm text-slate-500">
          The first person listed for a company becomes its main contact, which is where job links are emailed. The others are kept
          as extra contacts with their own notes. Companies already in the system are matched by name and only gain what&apos;s
          missing, so it&apos;s safe to upload the same file twice.
        </p>
        <ActionForm action={importVendors} className="space-y-4">
          <Field label="Spreadsheet (CSV)">
            <input name="file" type="file" accept=".csv,text/csv" required className={fileInputClass} />
          </Field>
          <Submit>Import</Submit>
        </ActionForm>
      </Card>
    </>
  );
}
