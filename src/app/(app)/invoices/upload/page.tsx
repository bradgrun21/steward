import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import type { BillRow } from "@/app/actions/invoice-upload";
import { InvoiceBulk } from "@/components/invoice-bulk";
import { PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { billTargets } from "@/lib/invoices";
import { locationOptions } from "@/lib/queries";
import { aiConfigured } from "@/lib/nameplate";
import { tradesFor } from "@/lib/constants";
import { CopyButton } from "@/components/copy-button";
import { Card } from "@/components/ui";
import { formatDateTime } from "@/lib/dates";
import { billsAddress, waitingFiles } from "@/lib/inbound";

export const metadata = { title: "Add invoices" };

export default async function UploadInvoices() {
  const { org } = await requireAdmin();
  const db = await getDb();
  const [assets, targets, vendors] = await Promise.all([
    db
      .select({ id: schema.assets.id, name: schema.assets.name, type: schema.assets.category, locationId: schema.assets.locationId })
      .from(schema.assets)
      .where(and(eq(schema.assets.orgId, org.id), eq(schema.assets.status, "active")))
      .orderBy(asc(schema.assets.name)),
    billTargets(org.id),
    db.select({ name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.orgId, org.id)).orderBy(asc(schema.vendors.name)),
  ]);
  const drafts = await db.select().from(schema.billDrafts).where(eq(schema.billDrafts.orgId, org.id)).orderBy(asc(schema.billDrafts.createdAt)).limit(300);
  const address = await billsAddress(org);
  const emailed = address ? await waitingFiles(org.id) : [];
  const locs = new Map((await locationOptions(org.id)).map((l) => [l.id, l]));
  const units = assets.map((a) => {
    const l = a.locationId ? locs.get(a.locationId) : undefined;
    return { id: a.id, name: a.name, type: a.type, building: l ? (l.parentId ? (locs.get(l.parentId)?.name ?? l.name) : l.name) : "No location set", place: l?.label ?? "" };
  });
  const rooms = [...locs.values()].map((l) => ({ id: l.id, label: l.label, building: l.parentId ? (locs.get(l.parentId)?.name ?? l.name) : l.name }));
  return (
    <>
      <PageHeader
        title="Add invoices"
        subtitle="Upload a stack of bills, forward them by email, or bring in a spreadsheet of old ones. Each one is kept as soon as it uploads, so you can leave and come back to finish checking them."
        back={{ href: "/invoices", label: "Invoices" }}
      />
      {address && (
        <div data-bills-address className="mb-4">
          <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 text-sm">
              <p className="font-semibold text-slate-900">Or forward them by email</p>
              <p className="text-slate-600">
                Send or forward any invoice or quote (PDF or picture) to this address. It shows up here to check, usually within a minute.
              </p>
              <code className="mt-1 block break-all text-slate-900">{address}</code>
            </div>
            <CopyButton text={address} label="Copy address" />
          </Card>
        </div>
      )}
      <p className="mb-4 text-sm text-slate-600" data-import-link>
        Have past invoices in a spreadsheet?{" "}
        <Link href="/invoices/import" className="font-semibold text-brand hover:underline">
          Import them all at once
        </Link>
        .
      </p>
      <InvoiceBulk drafts={drafts.map((d) => ({ id: d.id, storedName: d.storedName, filename: d.filename, message: d.message, inboundId: d.inboundId, row: d.row as unknown as BillRow }))} emailed={emailed.map((f) => ({ id: f.id, filename: f.filename, from: f.fromEmail, subject: f.subject, received: formatDateTime(f.createdAt, org.timezone) }))} trades={tradesFor(org)} targets={targets} vendors={vendors.map((v) => v.name)} assets={units} rooms={rooms} ai={aiConfigured()} />
    </>
  );
}
