import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import { locationOptions } from "./queries";

const { workOrders, vendors, documents, contractorReplies, locations, assets } = schema;

export type InvoiceRow = {
  id: string;
  number: number;
  title: string;
  amount: number; // exact, in dollars
  invoiceNumber: string | null;
  date: string | null; // invoice date, or the day the job was finished
  vendor: string | null;
  category: string | null;
  location: string | null;
  nte: number | null;
  exported: boolean;
  accounting: "yes" | "no" | null;
  revision: number;
  /** the attached invoice file (or the first file of any kind), to open straight from the list */
  file: { id: string; filename: string } | null;
};

/** Work orders that have a bill. `onlyNew` leaves out ones already sent to accounting. */
export async function listInvoices(orgId: string, onlyNew: boolean | "review", connection?: Pick<DB,"select">, selected?: string[]): Promise<InvoiceRow[]> {
  const db = connection ?? await getDb();
  const [rows, locs] = await Promise.all([
    db
      .select({ wo: workOrders, vendor: vendors.name })
      .from(workOrders)
      .leftJoin(vendors, and(eq(vendors.id, workOrders.vendorId), eq(vendors.orgId,orgId)))
      .where(
        and(
          eq(workOrders.orgId, orgId),
          isNotNull(workOrders.invoiceAmount),
          onlyNew ? isNull(workOrders.invoiceExportedAt) : undefined,
          onlyNew === "review" ? isNull(workOrders.invoiceAccounting) :
            onlyNew ? eq(workOrders.invoiceAccounting,"no") : undefined,
          selected ? inArray(workOrders.id,selected) : undefined,
        ),
      )
      .orderBy(desc(workOrders.invoiceDate), desc(workOrders.createdAt), asc(workOrders.id))
      .limit(2000),
    locationOptions(orgId, db),
  ]);
  const label = new Map(locs.map((l) => [l.id, l.label]));
  const files = new Map<string, { id: string; filename: string; invoice: boolean }>();
  const ids = rows.map((r) => r.wo.id);
  for (let i = 0; i < ids.length; i += 500) {
    const docs = await db
      .select({ id: documents.id, workOrderId: documents.workOrderId, filename: documents.filename, kind: documents.kind })
      .from(documents)
      .where(and(eq(documents.orgId, orgId), inArray(documents.workOrderId, ids.slice(i, i + 500))))
      .orderBy(asc(documents.createdAt), asc(documents.id));
    for (const d of docs) {
      const have = files.get(d.workOrderId);
      // the newest invoice file wins over reports and other attachments
      if (!have || d.kind === "invoice" || !have.invoice) files.set(d.workOrderId, { id: d.id, filename: d.filename, invoice: d.kind === "invoice" });
    }
  }
  return rows.map(({ wo, vendor }) => ({
    id: wo.id,
    number: wo.number,
    title: wo.title,
    amount: wo.invoiceCents !== null ? wo.invoiceCents / 100 : wo.invoiceAmount!,
    invoiceNumber: wo.invoiceNumber,
    date: wo.invoiceDate ?? (wo.completedAt ?? wo.createdAt).toISOString().slice(0, 10),
    vendor,
    category: wo.category,
    location: wo.invoiceMultipleLocations ? "Multiple locations" : wo.locationId ? (label.get(wo.locationId) ?? null) : null,
    nte: wo.nte,
    exported: wo.invoiceExportedAt !== null,
    accounting: wo.invoiceAccounting,
    revision: wo.invoiceRevision,
    file: files.has(wo.id) ? { id: files.get(wo.id)!.id, filename: files.get(wo.id)!.filename } : null,
  }));
}

export type BillTarget = {
  id: string;
  number: number;
  title: string;
  vendorId: string | null;
  vendorName: string | null;
  location?: string | null;
  locationId?: string | null;
  site?: string | null;
  assetId?: string | null;
  billed?: boolean;
  nteCents?: number | null;
  estimateCents?: number | null;
  serviceCents?: number | null;
  partsCents?: number | null;
  laborCents?: number | null;
  quoteCents?: number | null;
  serviceQuoteCents?: number | null;
  unclassifiedQuoteCents?: number | null;
};

type PricingText = Pick<typeof contractorReplies.$inferSelect, "body" | "insight">;

// These are references for review, never spending authorizations. The latest
// repair estimate replaces its entire breakdown. Do not carry old line prices
// into a revised estimate, or treat a standalone visit fee as a repair total.
function addPricing(target: BillTarget, { body, insight }: PricingText) {
  if (!["available", "estimate"].includes(insight.kind)) return;
  if (/\b(?:facilities|approv\w*|authori[sz]\w*|invoice|receipt|balance due)\b/i.test(body)) return;
  const amount = (label: string) => {
    const matches = insight.amounts.filter((a) => a.label === label);
    return matches.length === 1 ? matches[0].cents : undefined;
  };
  const service = amount("service call");
  const parts = amount("parts");
  const labor = amount("labor");
  const total = amount("total") ?? amount("estimate");
  target.serviceCents ??= service;
  if (target.estimateCents != null || (total == null && parts == null && labor == null)) return;
  if (
    parts == null && labor == null && insight.amounts.length === 1 &&
    /\b(?:service call|trip fee|diagnostic fee)\b/i.test(body) &&
    !/\b(?:repair|replac\w*|install\w*|parts|labor)\b/i.test(body)
  ) {
    target.serviceCents ??= total;
    return;
  }
  target.estimateCents = total;
  target.partsCents ??= parts;
  target.laborCents ??= labor;
}

/** Include billed orders for later quotes, but never select one for a second
 * invoice. Keep comparison data scoped to this client and current dispatch.
 * The optional connection lets approval recheck the figures in its transaction. */
export async function billTargets(orgId: string, connection?: Pick<DB, "select">): Promise<BillTarget[]> {
  const db = connection ?? await getDb();
  const since = new Date(Date.now() - 183 * 86400000);
  const eligible = and(
    eq(workOrders.orgId, orgId),
    ne(workOrders.status, "cancelled"),
    or(ne(workOrders.status, "done"), gt(workOrders.completedAt, since),
      and(isNull(workOrders.completedAt), gt(workOrders.createdAt, since))),
  );
  const [orders, places, quotes, messages] = await Promise.all([
    db.select({
      id: workOrders.id, number: workOrders.number, title: workOrders.title,
      vendorId: workOrders.vendorId, vendorName: vendors.name, assetId: workOrders.assetId,
      locationId: workOrders.locationId, assetLocation: assets.locationId,
      nte: workOrders.nte, invoiceAmount: workOrders.invoiceAmount, invoiceCents: workOrders.invoiceCents,
    }).from(workOrders)
      .leftJoin(vendors, and(eq(vendors.id, workOrders.vendorId), eq(vendors.orgId, orgId)))
      .leftJoin(assets, and(eq(assets.id, workOrders.assetId), eq(assets.orgId, orgId)))
      .where(eligible).orderBy(desc(workOrders.number)),
    db.select({ id: locations.id, name: locations.name, parentId: locations.parentId })
      .from(locations).where(eq(locations.orgId, orgId)),
    db.select({ id: workOrders.id, cents: documents.quoteCents, scope: documents.quoteScope })
      .from(documents).innerJoin(workOrders, eq(workOrders.id, documents.workOrderId))
      .where(and(eligible, eq(documents.orgId, orgId), eq(documents.kind, "other"), isNotNull(documents.quoteCents),
        or(isNull(workOrders.dispatchedAt), gte(documents.createdAt, workOrders.dispatchedAt))))
      .orderBy(desc(documents.createdAt), desc(documents.id)),
    db.select({ id: workOrders.id, insight: contractorReplies.insight, body: contractorReplies.body })
      .from(contractorReplies).innerJoin(workOrders, eq(workOrders.id, contractorReplies.workOrderId))
      .where(and(eligible, eq(contractorReplies.orgId, orgId), eq(contractorReplies.vendorId, workOrders.vendorId),
        isNull(contractorReplies.verification),
        or(isNull(workOrders.dispatchedAt), gte(contractorReplies.receivedAt, workOrders.dispatchedAt))))
      .orderBy(desc(contractorReplies.receivedAt), desc(contractorReplies.id)),
  ]);
  const rooms = new Map(places.map((l) => [l.id, l]));
  const targets = new Map<string, BillTarget>();
  for (const { locationId, assetLocation, nte, invoiceAmount, invoiceCents, ...order } of orders) {
    const room = rooms.get(locationId ?? assetLocation ?? "");
    const building = room?.parentId ? rooms.get(room.parentId) : undefined;
    targets.set(order.id, {
      ...order,
      locationId: room?.id,
      location: building && room ? building.name + " · " + room.name : room?.name,
      site: building?.name ?? room?.name,
      nteCents: nte === null ? null : nte * 100,
      billed: invoiceAmount !== null || invoiceCents !== null,
    });
  }
  for (const quote of quotes) {
    const target = targets.get(quote.id);
    if (!target) continue;
    if (quote.scope === "service") target.serviceQuoteCents ??= quote.cents;
    else if (quote.scope === "work") target.quoteCents ??= quote.cents;
    else target.unclassifiedQuoteCents ??= quote.cents;
  }
  for (const message of messages) {
    const target = targets.get(message.id);
    if (target) addPricing(target, message);
  }
  return [...targets.values()];
}
