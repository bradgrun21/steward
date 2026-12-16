import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { addContact, removeContact } from "@/app/actions/vendor-contacts";
import { emailVisit } from "@/app/actions/vendors";
import { ActionForm, Submit } from "@/components/action-form";
import { CopyButton } from "@/components/copy-button";
import { VendorForm } from "@/components/vendor-form";
import { WorkOrderList } from "@/components/work-order-list";
import { Card, Field, PageHeader, buttonClass, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { describeInterval, formatDate, todayIn } from "@/lib/dates";
import { emailConfigured } from "@/lib/notify";
import { ensureListToken, loadVisit, visitLink } from "@/lib/visit";
import { locationOptions } from "@/lib/queries";
import { listWorkOrders } from "@/lib/work-order-list";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Vendor" };

const { vendors, vendorContacts, workOrders, pmTasks, assets } = schema;

export default async function VendorPage({ params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireTab("vendors");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const db = await getDb();
  const [vendor] = await db
    .select()
    .from(vendors)
    .where(and(eq(vendors.id, id), eq(vendors.orgId, org.id)));
  if (!vendor) notFound();
  const [contacts, locs, history, visit, token, base] = await Promise.all([
    db.select().from(vendorContacts).where(eq(vendorContacts.vendorId, vendor.id)).orderBy(asc(vendorContacts.createdAt)),
    locationOptions(org.id),
    listWorkOrders(org.id, { where: eq(workOrders.vendorId, vendor.id), limit: 30 }),
    loadVisit(vendor),
    ensureListToken(vendor),
    baseUrl(),
  ]);
  // the recurring work and required inspections this vendor does, with the equipment each is for
  const recurring = await db
    .select({ t: pmTasks, asset: assets.name })
    .from(pmTasks)
    .leftJoin(assets, eq(assets.id, pmTasks.assetId))
    .where(and(eq(pmTasks.vendorId, vendor.id), eq(pmTasks.orgId, org.id), eq(pmTasks.active, true)))
    .orderBy(asc(pmTasks.nextDueDate));
  const link = visitLink(base, token);
  const pinned = visit.maps.reduce((n, m) => n + m.pins.length, 0);
  return (
    <>
      <PageHeader title={vendor.name} back={{ href: "/vendors", label: "Vendors" }} />
      <Card className="p-5">
        <VendorForm trades={tradesFor(org)} vendor={vendor} sites={locs.filter((l) => !l.parentId)} />
      </Card>
      <Card className="mt-6 p-5">
        <h2 className="font-semibold text-slate-900">Other contacts{contacts.length ? ` (${contacts.length})` : ""}</h2>
        <p className="mt-1 text-sm text-slate-500">People at {vendor.name} besides the main contact above: the owner, billing, a second technician.</p>
        {contacts.length > 0 && (
          <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100">
            {contacts.map((c) => (
              <li key={c.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">{c.name || c.email || c.phone}</p>
                  <p className="flex flex-wrap gap-x-3 text-slate-600">
                    {c.phone && <a href={`tel:${c.phone}`} className="hover:underline">{c.phone}</a>}
                    {c.email && <a href={`mailto:${c.email}`} className="hover:underline">{c.email}</a>}
                  </p>
                  {c.notes && <p className="mt-0.5 text-slate-500">{c.notes}</p>}
                </div>
                <ActionForm action={removeContact.bind(null, c.id)}>
                  <Submit variant="link-danger" confirm={`Remove ${c.name || "this contact"}?`}>Remove</Submit>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium text-brand">Add a contact</summary>
          <ActionForm key={contacts.length} action={addContact.bind(null, vendor.id)} className="mt-3 space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Name">
                <input name="name" maxLength={120} className={inputClass} />
              </Field>
              <Field label="Phone">
                <input name="phone" type="tel" maxLength={40} className={inputClass} />
              </Field>
              <Field label="Email">
                <input name="email" type="email" maxLength={200} className={inputClass} />
              </Field>
            </div>
            <Field label="Note (optional)">
              <input name="notes" maxLength={500} placeholder="e.g. Owner. Call for anything over $2,000" className={inputClass} />
            </Field>
            <Submit variant="secondary">Add contact</Submit>
          </ActionForm>
        </details>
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
      {recurring.length > 0 && (
        <section className="mt-6" data-vendor-tasks>
          <h2 className="mb-2 font-semibold text-slate-900">Recurring work and inspections</h2>
          <Card className="divide-y divide-slate-100">
            {recurring.map(({ t, asset }) => (
              <Link key={t.id} href={`/maintenance/${t.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-slate-900">{t.title}</span>
                  <span className="block truncate text-sm text-slate-500">{[t.compliance ? "Required inspection" : null, asset].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="shrink-0 text-sm text-slate-500">
                  {describeInterval(t.intervalValue, t.intervalUnit)} · next {formatDate(t.nextDueDate)}
                </span>
              </Link>
            ))}
          </Card>
        </section>
      )}
      {history.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 font-semibold text-slate-900">Jobs sent to this vendor</h2>
          <WorkOrderList rows={history} today={todayIn(org.timezone)} />
        </section>
      )}
    </>
  );
}
