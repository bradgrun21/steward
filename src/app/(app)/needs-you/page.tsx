import Link from "next/link";
import { and, count, eq, inArray } from "drizzle-orm";
import { recheckBills } from "@/app/actions/suggestions";
import { ActionForm, Submit } from "@/components/action-form";
import { SuggestionList, openSuggestions } from "@/components/suggestion-list";
import { Card, Empty, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { aiConfigured } from "@/lib/nameplate";

export const metadata = { title: "Needs you" };

const { workOrders, billDrafts } = schema;

export default async function NeedsYou() {
  const { org } = await requireAdmin();
  const db = await getDb();
  const items = await openSuggestions(org.id);
  const [[{ toApprove }], [{ drafts }], [{ review }]] = await Promise.all([
    db.select({ toApprove: count() }).from(workOrders).where(and(eq(workOrders.orgId, org.id), inArray(workOrders.status, ACTIVE_STATUSES), eq(workOrders.approvalStatus, "pending"))),
    db.select({ drafts: count() }).from(billDrafts).where(eq(billDrafts.orgId, org.id)),
    db.select({ review: count() }).from(workOrders).where(and(eq(workOrders.orgId, org.id), inArray(workOrders.status, ACTIVE_STATUSES), eq(workOrders.vendorStatus, "completed"))),
  ]);
  const also = [
    { n: toApprove, label: `work order${toApprove === 1 ? "" : "s"} to approve`, href: "/work-orders?view=approval" },
    { n: review, label: `finished job${review === 1 ? "" : "s"} to review`, href: "/work-orders" },
    { n: drafts, label: `uploaded invoice${drafts === 1 ? "" : "s"} to go through`, href: "/invoices/upload" },
  ].filter((a) => a.n > 0);
  const requests = items.filter((s) => !s.kind.startsWith("bill_"));
  const bills = items.filter((s) => s.kind.startsWith("bill_"));
  return (
    <>
      <PageHeader
        title="Needs you"
        subtitle="Steward sorts new requests and looks over every bill. Nothing here has been changed; each one waits for your answer."
        back={{ href: "/dashboard", label: "Home" }}
      />
      {also.length > 0 && (
        <div className="mb-5 flex flex-wrap gap-2" data-also-waiting>
          {also.map((a) => (
            <Link key={a.href + a.label} href={a.href} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50">
              {a.n} {a.label}
            </Link>
          ))}
        </div>
      )}
      {items.length === 0 && <Empty title="Nothing is waiting on you">New requests and bills are checked as they come in.</Empty>}
      {requests.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 font-semibold text-slate-900">Requests ({requests.length})</h2>
          <SuggestionList items={requests} />
        </section>
      )}
      {bills.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 font-semibold text-slate-900">Invoices ({bills.length})</h2>
          <SuggestionList items={bills} />
        </section>
      )}
      <Card className="mt-6 p-4">
        <h2 className="font-semibold text-slate-900">Check past invoices</h2>
        <p className="mt-1 text-sm text-slate-600">
          Looks over the last year of recorded bills for double billing, jobs over their limit, prices well above similar jobs, and work on equipment still under warranty.
        </p>
        <ActionForm action={recheckBills} className="mt-3">
          <Submit variant="secondary">Check the last year</Submit>
        </ActionForm>
        {!aiConfigured() && <p className="mt-3 text-xs text-slate-500">Requests are being sorted by plain word matching. With an AI key set up, Steward reads them properly.</p>}
      </Card>
    </>
  );
}
