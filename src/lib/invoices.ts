import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { locationOptions } from "./queries";

const { workOrders, vendors, documents } = schema;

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
  /** the attached invoice file (or the first file of any kind), to open straight from the list */
  file: { id: string; filename: string } | null;
};

/** Work orders that have a bill. `onlyNew` leaves out ones already sent to accounting. */
export async function listInvoices(orgId: string, onlyNew: boolean): Promise<InvoiceRow[]> {
  const db = await getDb();
  const [rows, locs] = await Promise.all([
    db
      .select({ wo: workOrders, vendor: vendors.name })
      .from(workOrders)
      .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
      .where(
        and(
          eq(workOrders.orgId, orgId),
          isNotNull(workOrders.invoiceAmount),
          onlyNew ? isNull(workOrders.invoiceExportedAt) : undefined,
        ),
      )
      .orderBy(desc(workOrders.invoiceDate), desc(workOrders.createdAt))
      .limit(2000),
    locationOptions(orgId),
  ]);
  const label = new Map(locs.map((l) => [l.id, l.label]));
  const files = new Map<string, { id: string; filename: string; invoice: boolean }>();
  const ids = rows.map((r) => r.wo.id);
  for (let i = 0; i < ids.length; i += 500) {
    const docs = await db
      .select({ id: documents.id, workOrderId: documents.workOrderId, filename: documents.filename, kind: documents.kind })
      .from(documents)
      .where(and(eq(documents.orgId, orgId), inArray(documents.workOrderId, ids.slice(i, i + 500))))
      .orderBy(asc(documents.createdAt));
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
    location: wo.locationId ? (label.get(wo.locationId) ?? null) : null,
    nte: wo.nte,
    exported: wo.invoiceExportedAt !== null,
    file: files.has(wo.id) ? { id: files.get(wo.id)!.id, filename: files.get(wo.id)!.filename } : null,
  }));
}

export type BillTarget = { id: string; number: number; title: string; vendorId: string | null; vendorName: string | null };

/**
 * Work orders a new bill could belong to: no bill yet, not cancelled, and
 * either still open or finished in the last six months.
 */
export async function billTargets(orgId: string): Promise<BillTarget[]> {
  const db = await getDb();
  const since = new Date(Date.now() - 183 * 86400000);
  const rows = await db
    .select({ id: workOrders.id, number: workOrders.number, title: workOrders.title, vendorId: workOrders.vendorId, vendorName: vendors.name, status: workOrders.status, completedAt: workOrders.completedAt })
    .from(workOrders)
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(and(eq(workOrders.orgId, orgId), isNull(workOrders.invoiceAmount)))
    .orderBy(desc(workOrders.number))
    .limit(1000);
  return rows
    .filter((r) => r.status !== "cancelled" && (!r.completedAt || r.completedAt > since))
    .slice(0, 300)
    .map(({ id, number, title, vendorId, vendorName }) => ({ id, number, title, vendorId, vendorName }));
}
