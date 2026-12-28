import { and, eq, isNotNull, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { BillRow, BillFile } from "@/app/actions/invoice-upload";
import { readInvoiceFile, type BillResult } from "./invoice-reader";
import { billTargets } from "./invoices";
import { suggestBill, vendorKey } from "./bill-review";
import { readDocument } from "./uploads";
import { isValidDate } from "./dates";

const { assets, vendors, workOrders } = schema;
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Finds the one asset a bill's wording points at ("Unit #9", "RTU 3"). Returns
 * "" unless exactly one asset fits, so a wrong unit is never guessed.
 */
function matchAsset(said: string | null, list: { id: string; name: string; code: string }[]): string {
  const want = key(said ?? "");
  if (!want) return "";
  const byCode = list.filter((a) => key(a.code) === want);
  if (byCode.length === 1) return byCode[0].id;
  const byName = list.filter((a) => key(a.name) === want);
  if (byName.length === 1) return byName[0].id;
  const within = list.filter((a) => ` ${key(a.name)} `.includes(` ${want} `));
  if (within.length === 1) return within[0].id;
  // "Unit #9" against "Rooftop unit 9 (Gym)": same number, and every other word the bill used is in the name
  const words = want.split(" ");
  const numbers = words.filter((w) => /^\d+$/.test(w));
  if (!numbers.length) return "";
  const loose = list.filter((a) => {
    const have = key(a.name).split(" ");
    return words.every((w) => have.includes(w));
  });
  return loose.length === 1 ? loose[0].id : "";
}

const money = (n: number | null) => (n !== null && Number.isFinite(n) && Math.abs(n) < 20_000_000 ? n.toFixed(2) : "");

const BLANK: BillRow = { vendor: "", invoiceNumber: "", date: "", amount: "", description: "", trade: "", items: [], vendorPhone: "", vendorEmail: "", vendorAddress: "", attachTo: "", duplicate: null, unsure: [] };


// Re-evaluate on opening the inbox and again at approval. A second copy may
// have arrived or been approved after the attachment was first read.
export async function refreshBillRows(
  orgId: string, rows: BillRow[], db?: Pick<DB, "select">, draftIds: string[] = [],
): Promise<BillRow[]> {
  if (!rows.length) return rows;
  const client = db ?? await getDb();
  const billed = await client
    .select({ number: workOrders.number, vendor: vendors.name, invoiceNumber: workOrders.invoiceNumber,
      cents: workOrders.invoiceCents, amount: workOrders.invoiceAmount, date: workOrders.invoiceDate })
    .from(workOrders)
    .leftJoin(vendors, and(eq(vendors.id, workOrders.vendorId), eq(vendors.orgId, orgId)))
    .where(and(eq(workOrders.orgId, orgId), isNotNull(workOrders.invoiceAmount)));
  const d = schema.billDrafts;
  const pending = await client.select({
    id: d.id, name: sql<string>`${d.row}->>'vendor'`, number: sql<string>`${d.row}->>'invoiceNumber'`,
  }).from(d).where(and(eq(d.orgId, orgId), sql`${d.row}->>'kind' = 'invoice'`));
  const byNumber = new Map<string, Set<string>>();
  for (const p of pending) {
    const ref = vendorKey(p.name || "") + ":" + key(p.number || "");
    if (!byNumber.has(ref)) byNumber.set(ref, new Set());
    byNumber.get(ref)!.add(p.id);
  }
  return rows.map((row, index) => {
    const number = key(row.invoiceNumber || "");
    const name = vendorKey(row.vendor || "");
    const total = Math.round(Number((row.amount || "").replace(/[$, ]/g, "")) * 100);
    const dupe = row.kind !== "quote" && billed.find(b => {
      const sameVendor = name && b.vendor && name === vendorKey(b.vendor);
      if (name && b.vendor && !sameVendor) return false;
      return (number && b.invoiceNumber && key(b.invoiceNumber) === number) ||
        (sameVendor && row.date && row.date === b.date && row.amount && total === (b.cents ?? (b.amount ?? 0) * 100));
    });
    const matches = byNumber.get(name + ":" + number);
    const repeated = row.kind === "invoice" && name && number && matches &&
      (matches.size > 1 || !matches.has(draftIds[index]));
    const duplicate = dupe ? `This looks like the bill already recorded on work order #${dupe.number}.`
      : repeated ? "Another draft has this vendor and invoice number. Check for a second copy." : null;
    return { ...row, duplicate };
  });
}

type Source = { storedName: string; filename: string; subject?: string | null };
export async function readStoredBill(orgId: string, base: Source): Promise<BillFile> {
  const stored = await readDocument(orgId, base.storedName);
  if (!stored) return { error: "The file is unavailable. Please upload it again." };
  const result = await readInvoiceFile(stored.data, stored.mime);
  return prepareBill(orgId, base, result);
}

export async function prepareBill(orgId: string, base: Source, result: BillResult): Promise<BillFile> {
  const db = await getDb();
  const targets = await billTargets(orgId, db);
  const source = { subject: base.subject ?? null, sourceFilename: base.filename };
  const suggest = (row: BillRow) => ({ ...row, ...suggestBill(row, targets) });
  if (!result.ok || !result.invoices.length) {
    const manual: BillRow = { ...BLANK, ...source, kind: "unknown", scope: "unknown" };
    return { ...base, message: !result.ok ? result.reason : "Check the attachment and enter its details or discard it.", rows: [suggest(manual)] };
  }
  const assetRows = await db.select({ id: assets.id, name: assets.name, code: assets.code })
    .from(assets).where(eq(assets.orgId, orgId));
  const rows = result.invoices.map((r): BillRow => {
    const total = r.total !== null && Number.isFinite(r.total) && r.total >= 0 && r.total < 20_000_000 ? Math.round(r.total * 100) : null;
    const date = r.invoiceDate && isValidDate(r.invoiceDate) ? r.invoiceDate : "";
    const number = (r.invoiceNumber ?? "").trim().slice(0, 60);
    return suggest({
      ...source, kind: r.kind ?? "unknown", scope: r.scope ?? "unknown",
      workOrderNumber: r.workOrderNumber,
      vendor: (r.vendor ?? "").trim().slice(0, 120),
      invoiceNumber: number,
      date,
      amount: total === null ? "" : (total / 100).toFixed(2),
      description: (r.description ?? "").slice(0, 200),
      trade: r.trade ?? "",
      items: r.lineItems.slice(0, 60).map((i) => ({
        description: i.description.slice(0, 300),
        detail: (i.detail ?? "").slice(0, 1000),
        quantity: i.quantity !== null && Number.isFinite(i.quantity) ? String(i.quantity) : "",
        unit: money(i.unitPrice),
        amount: money(i.amount),
        assetId: matchAsset(i.unit, assetRows),
        unitName: (i.unit ?? "").slice(0, 80),
      })),
      vendorPhone: (r.vendorPhone ?? "").slice(0, 40),
      vendorEmail: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.vendorEmail ?? "") ? r.vendorEmail!.toLowerCase().slice(0, 200) : "",
      vendorAddress: (r.vendorAddress ?? "").replace(/\s+/g, " ").slice(0, 300),
      attachTo: "",
      duplicate: null,
      unsure: r.unsure.slice(0, 6).map(u => u.slice(0, 300)),
    });
  });
  return { ...base, message: rows.length > 1 ? `${rows.length} documents share this file. Review each separately.` : null,
    rows: await refreshBillRows(orgId, rows, db) };
}
