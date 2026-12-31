import Link from "next/link";
import { and, asc, desc, eq } from "drizzle-orm";
import type { BillRow } from "@/app/actions/invoice-upload";
import { InvoiceBulk } from "@/components/invoice-bulk";
import { Card, PageHeader } from "@/components/ui";
import { Icon } from "@/components/icon";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { billTargets } from "@/lib/invoices";
import { refreshBillRows } from "@/lib/bill-extraction";
import { locationOptions } from "@/lib/queries";
import { aiConfigured } from "@/lib/nameplate";
import { tradesFor } from "@/lib/constants";
import { CopyButton } from "@/components/copy-button";
import { formatDateTime } from "@/lib/dates";
import { invoiceActivity } from "@/lib/invoice-activity";
import { billsAddress, waitingFiles } from "@/lib/inbound";

export const metadata = { title: "Invoice inbox" };

export default async function UploadInvoices() {
  const { org } = await requireAdmin();
  const db = await getDb();
  const { billDrafts: d, inboundFiles: mail } = schema;
  const [assets, targets, vendors, drafts, address, emailed, places, activity] = await Promise.all([
    db
      .select({ id: schema.assets.id, name: schema.assets.name, type: schema.assets.category, locationId: schema.assets.locationId })
      .from(schema.assets)
      .where(and(eq(schema.assets.orgId, org.id), eq(schema.assets.status, "active")))
      .orderBy(asc(schema.assets.name)),
    billTargets(org.id),
    db.select({ name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.orgId, org.id)).orderBy(asc(schema.vendors.name)),
    db.select({ draft: d, sender: mail.fromEmail, received: mail.createdAt })
      .from(d)
      .leftJoin(mail, and(eq(mail.id, d.inboundId), eq(mail.orgId, org.id)))
      .where(eq(d.orgId, org.id))
      .orderBy(desc(d.createdAt), asc(d.id))
      .limit(300),
    billsAddress(org),
    waitingFiles(org.id),
    locationOptions(org.id),
    invoiceActivity(org.id,org.timezone),
  ]);
  const rows = await refreshBillRows(org.id, drafts.map(({ draft }) => draft.row as unknown as BillRow), db, drafts.map(({ draft }) => draft.id));
  const locs = new Map(places.map((l) => [l.id, l]));
  const units = assets.map((a) => {
    const l = a.locationId ? locs.get(a.locationId) : undefined;
    return { id: a.id, locationId: a.locationId, name: a.name, type: a.type, building: l ? (l.parentId ? (locs.get(l.parentId)?.name ?? l.name) : l.name) : "No location set", place: l?.label ?? "" };
  });
  const rooms = [...locs.values()].map((l) => ({ id: l.id, label: l.label, building: l.parentId ? (locs.get(l.parentId)?.name ?? l.name) : l.name }));
  return (
    <>
      <PageHeader
        title="Invoice inbox"
        back={{ href: "/invoices", label: "Invoices" }}
      />
      {address ? (
        <div data-bills-address className="mb-4">
          <Card className="flex flex-wrap items-center justify-between gap-2 p-4 sm:gap-4">
            <span className="st-symbol hidden! sm:grid!"><Icon name="inbox" /></span>
            <div className="min-w-0 flex-1 basis-64 text-sm">
              <p className="font-semibold text-slate-900">Forward invoices for {org.name}</p>
              <code className="my-1 block select-all break-all font-medium text-brand">{address}</code>
              <p className="text-slate-600">Forward a PDF or photo. A subject like “Work order #123” helps match it.</p>
            </div>
            <CopyButton text={address} label="Copy address" />
          </Card>
        </div>
      ) : (
        <details className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
          <summary className="font-semibold">Email forwarding is off. Upload files below.</summary>
          <p className="mt-2 text-slate-600">Ask your administrator to connect the receiving domain and signed email webhook in Resend. Your forwarding address will appear here.</p>
        </details>
      )}
      <InvoiceBulk
        key={org.id} orgId={org.id} activity={activity}
        drafts={drafts.map(({ draft, sender, received }, i) => ({
          id: draft.id, revision: draft.revision, storedName: draft.storedName, filename: draft.filename, message: draft.message, inboundId: draft.inboundId,
          sender, received: received ? formatDateTime(received, org.timezone) : null, row: rows[i],
        }))}
        emailed={emailed.map((f) => ({ id: f.id, filename: f.filename, from: f.fromEmail, subject: f.subject, received: formatDateTime(f.createdAt, org.timezone) }))}
        trades={tradesFor(org)} targets={targets} vendors={vendors.map((v) => v.name)} assets={units} rooms={rooms} ai={aiConfigured()}
      />
      <p className="mt-6 text-sm text-slate-600" data-import-link>
        Have older invoices?{" "}
        <Link href="/invoices/import" className="font-semibold text-brand hover:underline">Import a spreadsheet</Link>
      </p>
    </>
  );
}
