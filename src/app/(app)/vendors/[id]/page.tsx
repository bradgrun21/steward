import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { VendorForm } from "@/components/vendor-form";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireSession } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { listWorkOrders } from "@/lib/work-order-list";

export const metadata = { title: "Vendor" };

const { vendors, workOrders } = schema;

export default async function VendorPage({ params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireSession();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = await getDb();
  const [vendor] = await db
    .select()
    .from(vendors)
    .where(and(eq(vendors.id, id), eq(vendors.orgId, org.id)));
  if (!vendor) notFound();
  const [locs, history] = await Promise.all([
    locationOptions(org.id),
    listWorkOrders(org.id, { where: eq(workOrders.vendorId, vendor.id), limit: 30 }),
  ]);
  return (
    <>
      <PageHeader title={vendor.name} back={{ href: "/vendors", label: "Vendors" }} />
      <Card className="p-5">
        <VendorForm vendor={vendor} sites={locs.filter((l) => !l.parentId)} />
      </Card>
      {history.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 font-semibold text-slate-900">Jobs sent to this vendor</h2>
          <WorkOrderList rows={history} today={todayIn(org.timezone)} />
        </section>
      )}
    </>
  );
}
