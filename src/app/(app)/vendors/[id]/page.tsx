import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { emailVisit } from "@/app/actions/vendors";
import { ActionForm, Submit } from "@/components/action-form";
import { CopyButton } from "@/components/copy-button";
import { VendorForm } from "@/components/vendor-form";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, PageHeader, buttonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { todayIn } from "@/lib/dates";
import { emailConfigured } from "@/lib/notify";
import { ensureListToken, loadVisit, visitLink } from "@/lib/visit";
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
  const [locs, history, visit, token, base] = await Promise.all([
    locationOptions(org.id),
    listWorkOrders(org.id, { where: eq(workOrders.vendorId, vendor.id), limit: 30 }),
    loadVisit(vendor),
    ensureListToken(vendor),
    baseUrl(),
  ]);
  const link = visitLink(base, token);
  const pinned = visit.maps.reduce((n, m) => n + m.pins.length, 0);
  return (
    <>
      <PageHeader title={vendor.name} back={{ href: "/vendors", label: "Vendors" }} />
      <Card className="p-5">
        <VendorForm vendor={vendor} sites={locs.filter((l) => !l.parentId)} />
      </Card>
      <Card className="mt-6 p-5">
        <h2 className="font-semibold text-slate-900">Visit list</h2>
        <p className="mt-1 text-sm text-slate-500">
          {visit.count === 0
            ? "Nothing is open for this vendor right now. Their open jobs and the focus items on them collect here as one list."
            : `${visit.count} open thing${visit.count === 1 ? "" : "s"} for ${vendor.name}${pinned ? `, ${pinned} pinned on the map` : ""}. One page with every job, focus item, photo and the map. Items stay on it until your team checks them off.`}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <a href={`/visit/${token}`} target="_blank" rel="noreferrer" className={buttonClass}>Open the list</a>
          <CopyButton text={link} label="Copy link for the vendor" />
          {visit.count > 0 && (
            <ActionForm action={emailVisit.bind(null, vendor.id)}>
              <Submit variant="secondary" confirm={`Email the list to ${vendor.name} now?`}>Email it</Submit>
            </ActionForm>
          )}
        </div>
        {!emailConfigured() && visit.count > 0 && (
          <p className="mt-2 text-xs text-slate-500">Email isn&apos;t set up yet, so copy the link and text or email it yourself.</p>
        )}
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
