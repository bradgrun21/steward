import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Session } from "./auth";
import { listInvoices, type InvoiceRow } from "./invoices";
import { formatDateTime } from "./dates";
import { toCsv } from "./csv";
import { filterInvoices, type InvoiceFilter } from "./invoice-filter";

const { invoiceExports: batches, workOrders: orders, workOrderEvents: events } = schema;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
export const previewKey = (rows: InvoiceRow[]) => digest(rows);
export const invoiceKey = (row: InvoiceRow) => digest(row);
export const statusOf = (row: Pick<InvoiceRow, "accounting" | "exported">) =>
  row.accounting === "yes"
    ? "Already in accounting"
    : row.exported
      ? row.accounting === "no"
        ? "Marked as sent"
        : "Previously excluded"
      : row.accounting === "no"
        ? "Next export"
        : "Needs accounting review";

export function invoiceCsv(rows: InvoiceRow[], base: string, history = false) {
  return toCsv([
    [
      "Bill No",
      "Vendor",
      "Bill Date",
      "Amount",
      "Category",
      "Memo",
      "Location",
      "Work Order",
      "File",
      ...(history ? ["Accounting status"] : []),
    ],
    ...rows.map((r) => [
      r.invoiceNumber ?? `WO-${r.number}`,
      r.vendor ?? "",
      r.date ?? "",
      r.amount.toFixed(2),
      r.category ?? "",
      r.title,
      r.location ?? "",
      r.number,
      r.file ? `${base}/docs/${r.file.id}` : "",
      ...(history ? [statusOf(r)] : []),
    ]),
  ]);
}

// The preview, CSV and receipt are made from exactly the same row versions.
export async function prepareExport(session: Session, filter: InvoiceFilter, key: string, base: string) {
  if (session.user.role !== "admin" || session.hidden.includes("invoices"))
    return { error: "Administrator access required." };
  const { org, user } = session;
  const rows = filterInvoices(await listInvoices(org.id, true), filter);
  if (!rows.length || previewKey(rows) !== key)
    return { error: "The invoice list changed. Refresh and check the new total before downloading." };
  const db = await getDb();
  const cents = rows.reduce((t, r) => t + Math.round(r.amount * 100), 0);
  const [batch] = await db
    .insert(batches)
    .values({ orgId: org.id, userId: user.id, cents, entries: rows.map((r) => ({ id: r.id, version: invoiceKey(r) })) })
    .returning({ id: batches.id });
  return { csv: invoiceCsv(rows, base), id: batch.id, count: rows.length, cents };
}

// Allow the same reviewer to confirm a specific file after leaving Steward to send it.
export async function recentDownloads({ org, user, hidden }: Session) {
  if (user.role !== "admin" || hidden.includes("invoices")) return [];
  const db = await getDb();
  const rows = await db
    .select({
      id: batches.id,
      cents: batches.cents,
      created: batches.createdAt,
      count: sql<number>`jsonb_array_length(${batches.entries})`,
    })
    .from(batches)
    .where(and(eq(batches.orgId, org.id), eq(batches.userId, user.id), isNull(batches.confirmedAt)))
    .orderBy(desc(batches.createdAt))
    .limit(5);
  return rows.map((r) => ({ ...r, created: formatDateTime(r.created, org.timezone) }));
}

export async function confirmExport({ org, user, hidden }: Session, id: string) {
  if (user.role !== "admin" || hidden.includes("invoices") || !uuid.test(id))
    return { error: "Choose the download you sent to accounting." };
  const db = await getDb();
  return db.transaction(async (tx) => {
    const where = and(eq(batches.orgId, org.id), eq(batches.userId, user.id), eq(batches.id, id));
    const [batch] = await tx.select().from(batches).where(where).for("update");
    if (!batch) return { error: "This export is unavailable." };
    if (batch.confirmedAt) return { ok: "This export was already confirmed." };
    const ids = batch.entries.map((r) => r.id);
    const versions = new Map(batch.entries.map((r) => [r.id, r.version]));
    await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.orgId, org.id), inArray(orders.id, ids)))
      .orderBy(asc(orders.id))
      .for("update");
    const current = await listInvoices(org.id, true, tx, ids);
    const unchanged = current.filter((r) => versions.get(r.id) === invoiceKey(r)).map((r) => r.id);
    const changed = current.filter((r) => versions.get(r.id) !== invoiceKey(r)).map((r) => r.id);
    const now = new Date();
    if (unchanged.length)
      await tx
        .update(orders)
        .set({ invoiceExportedAt: now, invoiceRevision: sql`${orders.invoiceRevision}+1` })
        .where(
          and(
            eq(orders.orgId, org.id),
            inArray(orders.id, unchanged),
            isNull(orders.invoiceExportedAt),
            eq(orders.invoiceAccounting, "no"),
          ),
        );
    // The old amount may have been entered. Do not put a changed invoice into another export unreviewed.
    if (changed.length)
      await tx
        .update(orders)
        .set({ invoiceAccounting: null, invoiceRevision: sql`${orders.invoiceRevision}+1` })
        .where(and(eq(orders.orgId, org.id), inArray(orders.id, changed)));
    const changes = new Set(changed);
    for (let i = 0; i < current.length; i += 250)
      await tx.insert(events).values(
        current.slice(i, i + 250).map((r) => ({
          orgId: org.id,
          workOrderId: r.id,
          userId: user.id,
          type: "comment" as const,
          body: changes.has(r.id)
            ? "Invoice changed since download. Check accounting before exporting again."
            : `Invoice marked as sent to accounting in export ${id.slice(0, 8)}.`,
        })),
      );
    await tx.update(batches).set({ confirmedAt: now }).where(where);
    const skipped = ids.length - unchanged.length;
    return {
      ok:
        `Marked ${unchanged.length} as sent to accounting.` +
        (skipped ? ` ${skipped} changed or already handled. Check accounting review.` : ""),
    };
  });
}

export async function changeAccounting({ org, user, hidden }: Session, id: string, key: string, answer: string) {
  if (user.role !== "admin" || hidden.includes("invoices") || !uuid.test(id) || (answer !== "yes" && answer !== "no")) {
    return { error: "Choose Yes or No for this invoice." };
  }
  const db = await getDb();
  return db.transaction(async (tx) => {
    const where = and(eq(orders.orgId, org.id), eq(orders.id, id), isNotNull(orders.invoiceAmount));
    await tx.select({ id: orders.id }).from(orders).where(where).for("update");
    const [row] = await listInvoices(org.id, false, tx, [id]);
    if (!row || invoiceKey(row) !== key)
      return { error: "Invoice changed. Refresh before changing accounting status." };
    await tx
      .update(orders)
      .set({ invoiceAccounting: answer, invoiceExportedAt: null, invoiceRevision: row.revision + 1 })
      .where(where);
    await tx
      .insert(events)
      .values({
        orgId: org.id,
        workOrderId: id,
        userId: user.id,
        type: "comment",
        body: `Accounting status changed from “${statusOf(row)}” to “${answer === "yes" ? "Already in accounting" : "Next export"}”.`,
      });
    return { ok: "Accounting status saved." };
  });
}
