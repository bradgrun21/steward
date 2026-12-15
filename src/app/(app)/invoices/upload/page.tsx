import { and, asc, eq } from "drizzle-orm";
import { InvoiceBulk } from "@/components/invoice-bulk";
import { PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { billTargets } from "@/lib/invoices";
import { locationOptions } from "@/lib/queries";
import { aiConfigured } from "@/lib/nameplate";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Upload invoices" };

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
  const locs = new Map((await locationOptions(org.id)).map((l) => [l.id, l]));
  const units = assets.map((a) => {
    const l = a.locationId ? locs.get(a.locationId) : undefined;
    return { id: a.id, name: a.name, type: a.type, building: l ? (l.parentId ? (locs.get(l.parentId)?.name ?? l.name) : l.name) : "No location set", place: l?.label ?? "" };
  });
  return (
    <>
      <PageHeader
        title="Upload invoices"
        subtitle="Add a stack of bills at once. Check each line, then save. The file is kept with the work order."
        back={{ href: "/invoices", label: "Invoices" }}
      />
      <InvoiceBulk trades={tradesFor(org)} targets={targets} vendors={vendors.map((v) => v.name)} assets={units} ai={aiConfigured()} />
    </>
  );
}
