import { asc, eq } from "drizzle-orm";
import { InvoiceBulk } from "@/components/invoice-bulk";
import { PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { billTargets } from "@/lib/invoices";
import { aiConfigured } from "@/lib/nameplate";

export const metadata = { title: "Upload invoices" };

export default async function UploadInvoices() {
  const { org } = await requireAdmin();
  const db = await getDb();
  const [targets, vendors] = await Promise.all([
    billTargets(org.id),
    db.select({ name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.orgId, org.id)).orderBy(asc(schema.vendors.name)),
  ]);
  return (
    <>
      <PageHeader
        title="Upload invoices"
        subtitle="Add a stack of bills at once. Check each line, then save. The file is kept with the work order."
        back={{ href: "/invoices", label: "Invoices" }}
      />
      <InvoiceBulk targets={targets} vendors={vendors.map((v) => v.name)} ai={aiConfigured()} />
    </>
  );
}
