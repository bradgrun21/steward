import { and, eq, gte, inArray, isNotNull, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { priceHistory } from "./pricing";
import { coveredByWarranty, duplicateBill, highPrice, overLimit, type Bill } from "./watchdog-rules";

const { workOrders, assets, invoiceLines, invoiceLineAssets, suggestions } = schema;

const centsOf = (wo: { invoiceCents: number | null; invoiceAmount: number | null }) => wo.invoiceCents ?? (wo.invoiceAmount ?? 0) * 100;

/** Looks a recorded bill over and leaves a note for a person when something is off. Never changes the bill. */
export async function checkBill(orgId: string, workOrderId: string): Promise<number> {
  try {
    const db = await getDb();
    const [wo] = await db.select().from(workOrders).where(and(eq(workOrders.id, workOrderId), eq(workOrders.orgId, orgId)));
    if (!wo || wo.invoiceAmount === null) return 0;
    const bill: Bill = { id: wo.id, number: wo.number, vendorId: wo.vendorId, cents: centsOf(wo), invoiceNumber: wo.invoiceNumber, invoiceDate: wo.invoiceDate, nte: wo.nte };
    const rows: (typeof suggestions.$inferInsert)[] = [];
    const add = (kind: "bill_duplicate" | "bill_high" | "bill_over_limit" | "bill_warranty", title: string, detail: string, data: Record<string, string> = {}) =>
      rows.push({ orgId, workOrderId: wo.id, kind, title, detail, data, madeBy: "rules" });

    if (wo.vendorId) {
      const others = await db
        .select()
        .from(workOrders)
        .where(and(eq(workOrders.orgId, orgId), eq(workOrders.vendorId, wo.vendorId), isNotNull(workOrders.invoiceAmount)))
        .limit(2000);
      const dup = duplicateBill(
        bill,
        others.map((o) => ({ id: o.id, number: o.number, vendorId: o.vendorId, cents: centsOf(o), invoiceNumber: o.invoiceNumber, invoiceDate: o.invoiceDate, nte: o.nte })),
      );
      if (dup) add("bill_duplicate", `#${wo.number} may be billed twice`, dup.why, { otherId: dup.other.id, otherNumber: String(dup.other.number) });
    }
    const over = overLimit(bill);
    if (over) add("bill_over_limit", `#${wo.number} came in over its limit`, over);

    const past = await priceHistory(wo, 7);
    // only jobs that are alike in more than trade
    const alike = (past?.jobs ?? []).filter((j) => j.score >= 3.5).map((j) => j.amount);
    const high = highPrice(bill.cents, alike);
    if (high) add("bill_high", `#${wo.number} cost more than usual`, high.why);

    const lineUnits = await db.select({ id: invoiceLines.assetId }).from(invoiceLines).where(and(eq(invoiceLines.workOrderId, wo.id), isNotNull(invoiceLines.assetId)));
    const shared = await db.select({ id: invoiceLineAssets.assetId }).from(invoiceLineAssets).where(eq(invoiceLineAssets.workOrderId, wo.id));
    const ids = [...new Set([wo.assetId, ...lineUnits.map((l) => l.id), ...shared.map((l) => l.id)].filter((x): x is string => !!x))];
    if (ids.length) {
      const units = await db.select({ name: assets.name, warrantyExpires: assets.warrantyExpires }).from(assets).where(and(eq(assets.orgId, orgId), inArray(assets.id, ids)));
      const w = coveredByWarranty(wo.invoiceDate, units);
      if (w) add("bill_warranty", `#${wo.number} may be covered by warranty`, w);
    }
    if (rows.length) await db.insert(suggestions).values(rows).onConflictDoNothing();
    return rows.length;
  } catch (e) {
    console.error("Bill check failed:", e);
    return 0;
  }
}

/** Runs the checks over the last year's bills. Notes already answered are not raised again. */
export async function checkRecentBills(orgId: string): Promise<number> {
  const db = await getDb();
  const since = new Date(Date.now() - 365 * 86_400_000);
  const bills = await db
    .select({ id: workOrders.id })
    .from(workOrders)
    .where(and(eq(workOrders.orgId, orgId), isNotNull(workOrders.invoiceAmount), or(gte(workOrders.createdAt, since), gte(workOrders.completedAt, since))))
    .limit(3000);
  const before = await db.select({ id: suggestions.id }).from(suggestions).where(eq(suggestions.orgId, orgId));
  for (const b of bills) await checkBill(orgId, b.id);
  const after = await db.select({ id: suggestions.id }).from(suggestions).where(eq(suggestions.orgId, orgId));
  return after.length - before.length;
}
