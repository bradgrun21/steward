import { createHash } from "node:crypto";
import type { DuplicateMatch } from "./bill-decisions";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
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


function amountOf(value: string) {
  const raw = (value ?? "").replace(/[$,\s]/g,"");
  return raw && Number.isFinite(Number(raw)) ? Math.round(Number(raw)*100) : null;
}

type Candidate = Omit<DuplicateMatch,"why"> & { fingerprint?: string | null };

function duplicateReason(row: BillRow, match: Candidate) {
  if (row.fingerprint && match.fingerprint === row.fingerprint) return "Same file contents";
  const vendor = vendorKey(row.vendor || "");
  const sameVendor = vendor && vendor === vendorKey(match.vendor);
  if (vendor && match.vendor && !sameVendor) return "";
  const number = key(row.invoiceNumber || "").replaceAll(" ", "");
  const other = key(match.number).replaceAll(" ", "");
  if (number && number === other) return sameVendor ? "Same vendor and invoice number" : "Same invoice number, vendor unconfirmed";
  if (sameVendor && row.date && row.date === match.date && match.cents != null && amountOf(row.amount) === match.cents) {
    return "Same vendor, date and amount";
  }
  return "";
}

// Recheck against both queues whenever a draft is edited, opened or approved.
// Never pair different documents by file alone within one multi-invoice PDF.
export async function refreshBillRows(
  orgId: string, rows: BillRow[], db?: Pick<DB, "select">, draftIds: string[] = [],
): Promise<BillRow[]> {
  if (!rows.length) return rows;
  const client = db ?? await getDb();
  const { documents: doc, billDrafts: d, locations: l } = schema;
  const billed = await client
    .select({ id: workOrders.id, order: workOrders.number, vendor: vendors.name, number: workOrders.invoiceNumber,
      cents: workOrders.invoiceCents, amount: workOrders.invoiceAmount, date: workOrders.invoiceDate,
      locationId: workOrders.locationId, multiple: workOrders.invoiceMultipleLocations,
      docId: doc.id, filename: doc.filename, fingerprint: doc.invoiceFingerprint })
    .from(workOrders)
    .leftJoin(vendors, and(eq(vendors.id, workOrders.vendorId), eq(vendors.orgId, orgId)))
    .leftJoin(doc, and(eq(doc.workOrderId, workOrders.id), eq(doc.orgId, orgId), eq(doc.kind, "invoice")))
    .where(and(eq(workOrders.orgId, orgId), isNotNull(workOrders.invoiceAmount)))
    .orderBy(desc(doc.createdAt));
  const pending = await client.select({
    id: d.id, filename: d.filename, vendor: sql<string>`${d.row}->>'vendor'`, number: sql<string>`${d.row}->>'invoiceNumber'`,
    date: sql<string>`${d.row}->>'date'`, amount: sql<string>`${d.row}->>'amount'`, fingerprint: sql<string>`${d.row}->>'fingerprint'`,
    location: sql<string>`${d.row}->>'locationOverride'`,
    rooms: sql<string[]>`jsonb_path_query_array(${d.row}, '$.items[*].roomIds[*]')`,
  }).from(d).where(and(eq(d.orgId, orgId), sql`${d.row}->>'kind' = 'invoice'`));
  const places = new Map((await client.select({id:l.id,name:l.name,parentId:l.parentId}).from(l).where(eq(l.orgId,orgId)))
    .map(p=>[p.id,p]));
  const label = (id?: string|null) => {
    if (id === "multiple") return "Multiple locations";
    const place = places.get(id ?? "");
    const building = places.get(place?.parentId ?? "");
    return [building?.name,place?.name].filter(Boolean).join(" › ");
  };
  const candidates: Candidate[] = [
    ...billed.map(b=>({
      id:b.id, order:b.order, vendor:b.vendor ?? "", number:b.number ?? "", date:b.date ?? "",
      cents:b.cents ?? (b.amount ?? 0)*100, location:label(b.multiple ? "multiple" : b.locationId),
      filename:b.filename ?? "", fileUrl:b.docId ? "/docs/"+b.docId : "", fingerprint:b.fingerprint,
    })),
    ...pending.map(p=>({
      id:p.id,order:null,vendor:p.vendor ?? "",number:p.number ?? "",date:p.date ?? "",cents:amountOf(p.amount),
      location:label(p.location) || [...new Set((p.rooms ?? []).map(label).filter(Boolean))].join(", "),
      filename:p.filename,fileUrl:"/invoices/draft/"+p.id,fingerprint:p.fingerprint,
    })),
  ];
  return rows.map((row,index)=>{
    const found = new Map<string,DuplicateMatch>();
    if (row.kind !== "quote") for (const c of candidates) {
      if (c.id === draftIds[index] || found.has(c.id)) continue;
      const why = duplicateReason(row,c);
      if (why) found.set(c.id,{id:c.id,order:c.order,vendor:c.vendor,number:c.number,date:c.date,cents:c.cents,
        location:c.location,filename:c.filename,fileUrl:c.fileUrl,why});
    }
    const matches = [...found.values()].sort((a,b)=>Number(!a.order)-Number(!b.order) || a.id.localeCompare(b.id));
    const first = matches[0];
    const duplicate = first ? (first.order ? `This looks like the bill already recorded on work order #${first.order}.`
      : "Another draft may be the same invoice.") + " " + first.why + "." : null;
    return { ...row, duplicate, matches };
  });
}

type Source = { storedName: string; filename: string; subject?: string | null };
export async function readStoredBill(orgId: string, base: Source): Promise<BillFile> {
  const stored = await readDocument(orgId, base.storedName);
  if (!stored) return { error: "The file is unavailable. Please upload it again." };
  const result = await readInvoiceFile(stored.data, stored.mime);
  return prepareBill(orgId, base, result, createHash("sha256").update(stored.data).digest("hex"));
}

export async function prepareBill(orgId: string, base: Source, result: BillResult, hash?: string): Promise<BillFile> {
  const db = await getDb();
  const targets = await billTargets(orgId, db);
  const source = { subject: base.subject ?? null, sourceFilename: base.filename };
  const suggest = (row: BillRow) => ({ ...row, ...suggestBill(row, targets) });
  if (!result.ok || !result.invoices.length) {
    const manual: BillRow = { ...BLANK, fingerprint: hash ? hash + "/0" : undefined, ...source, kind: "unknown", scope: "unknown" };
    return { ...base, message: !result.ok ? result.reason : "Check the attachment and enter its details or discard it.", rows: [suggest(manual)] };
  }
  const assetRows = await db.select({ id: assets.id, name: assets.name, code: assets.code })
    .from(assets).where(eq(assets.orgId, orgId));
  const rows = result.invoices.map((r,index): BillRow => {
    const total = r.total !== null && Number.isFinite(r.total) && r.total >= 0 && r.total < 20_000_000 ? Math.round(r.total * 100) : null;
    const date = r.invoiceDate && isValidDate(r.invoiceDate) ? r.invoiceDate : "";
    const number = (r.invoiceNumber ?? "").trim().slice(0, 60);
    return suggest({
      ...source, fingerprint: hash ? hash + "/" + index : undefined, kind: r.kind ?? "unknown", scope: r.scope ?? "unknown",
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
