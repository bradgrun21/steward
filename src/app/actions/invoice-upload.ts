"use server";

import { and, eq, isNotNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { ASSET_CATEGORIES } from "@/lib/constants";
import { isValidDate } from "@/lib/dates";
import { cents, rateLimited, str } from "@/lib/form";
import { readInvoiceFile } from "@/lib/invoice-reader";
import { billTargets } from "@/lib/invoices";
import { dollars } from "@/lib/money";
import { aiConfigured } from "@/lib/nameplate";
import { documentExists, readDocument, removeStored, saveDocument } from "@/lib/uploads";

const { organizations, workOrders, workOrderEvents, vendors, documents } = schema;

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export type BillRow = {
  vendor: string;
  invoiceNumber: string;
  date: string;
  amount: string;
  description: string;
  trade: string;
  /** id of an existing work order this bill looks like it belongs to, or "" */
  attachTo: string;
  /** set when a bill like this is already recorded */
  duplicate: string | null;
  unsure: string[];
};

export type BillFile =
  | { error: string }
  | { storedName: string; filename: string; message: string | null; rows: BillRow[] };

const BLANK: BillRow = { vendor: "", invoiceNumber: "", date: "", amount: "", description: "", trade: "", attachTo: "", duplicate: null, unsure: [] };

/** Keeps one uploaded PDF or picture and, when AI is set up, reads the bills in it. */
export async function readBills(fd: FormData): Promise<BillFile> {
  const { org } = await requireAdmin();
  if (await rateLimited("bills", 300, 60 * 60 * 1000)) return { error: "That's a lot of files in one hour. Try again shortly." };
  let file;
  try {
    file = await saveDocument(org.id, fd.get("file"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!file) return { error: "That file was empty." };
  const base = { storedName: file.storedName, filename: file.filename };
  if (!aiConfigured()) return { ...base, message: null, rows: [BLANK] };
  const stored = await readDocument(org.id, file.storedName);
  if (!stored) return { error: "The file didn't save. Try again." };
  const result = await readInvoiceFile(stored.data, stored.mime);
  if (!result.ok) return { ...base, message: result.reason, rows: [BLANK] };
  if (!result.invoices.length) return { ...base, message: "No invoice could be read in this file. Type the details in, or remove it.", rows: [BLANK] };

  const db = await getDb();
  const [vendorRows, targets, billed] = await Promise.all([
    db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.orgId, org.id)),
    billTargets(org.id),
    db
      .select({ number: workOrders.number, vendorId: workOrders.vendorId, invoiceNumber: workOrders.invoiceNumber, cents: workOrders.invoiceCents, date: workOrders.invoiceDate })
      .from(workOrders)
      .where(and(eq(workOrders.orgId, org.id), isNotNull(workOrders.invoiceAmount))),
  ]);
  const vendorByKey = new Map(vendorRows.map((v) => [key(v.name), v]));
  const rows = result.invoices.map((r): BillRow => {
    const known = r.vendor ? vendorByKey.get(key(r.vendor)) : undefined;
    const total = r.total !== null && Number.isFinite(r.total) && r.total >= 0 ? Math.round(r.total * 100) : null;
    const date = r.invoiceDate && isValidDate(r.invoiceDate) ? r.invoiceDate : "";
    const number = (r.invoiceNumber ?? "").trim().slice(0, 60);
    const dupe = billed.find(
      (b) =>
        (!known || !b.vendorId || b.vendorId === known.id) &&
        ((number && b.invoiceNumber && key(b.invoiceNumber) === key(number) && (total === null || b.cents === null || b.cents === total)) ||
          (known && b.vendorId === known.id && total !== null && b.cents === total && date && b.date === date)),
    );
    // a job number printed on the bill wins; otherwise the vendor's only unbilled job
    const mine = known ? targets.filter((t) => t.vendorId === known.id) : [];
    const attach = targets.find((t) => r.workOrderNumber !== null && t.number === r.workOrderNumber && (!known || !t.vendorId || t.vendorId === known.id)) ?? (mine.length === 1 ? mine[0] : null);
    return {
      vendor: (known?.name ?? r.vendor ?? "").slice(0, 120),
      invoiceNumber: number,
      date,
      amount: total === null ? "" : (total / 100).toFixed(2),
      description: (r.description ?? "").slice(0, 200),
      trade: r.trade ?? "",
      attachTo: attach?.id ?? "",
      duplicate: dupe ? `This looks like the bill already recorded on work order #${dupe.number}.` : null,
      unsure: r.unsure.slice(0, 6),
    };
  });
  return { ...base, message: rows.length > 1 ? `${rows.length} invoices were found in this file.` : null, rows };
}

export type BillSaved = { error: string } | { id: string; number: number };

/** Records one reviewed bill: on an existing work order, or as a new finished one. */
export async function saveBill(fd: FormData): Promise<BillSaved> {
  const { org, user } = await requireAdmin();
  const storedName = str(fd, "storedName");
  const stored = await readDocument(org.id, storedName);
  if (!stored) return { error: "The uploaded file is no longer there. Remove this line and add the file again." };
  const exact = cents(fd, "amount");
  if (exact === null) return { error: "Enter the amount, like 385.00." };
  const date = str(fd, "date");
  if (!isValidDate(date)) return { error: "Enter the invoice date." };
  const attachTo = str(fd, "attachTo");
  const description = str(fd, "description", 200);
  const vendorName = str(fd, "vendor", 120);
  const trade = ASSET_CATEGORIES.find((c) => c === str(fd, "trade")) ?? null;
  const invoiceNumber = str(fd, "invoiceNumber", 60) || null;
  const filename = (str(fd, "filename", 120) || "invoice").replace(/[^\w .()-]/g, "_");
  const invoice = { invoiceAmount: Math.round(exact / 100), invoiceCents: exact, invoiceNumber, invoiceDate: date };
  const doc = { orgId: org.id, kind: "invoice" as const, filename, storedName, mime: stored.mime, size: stored.data.length, uploadedById: user.id };
  const db = await getDb();

  if (attachTo) {
    if (!/^[0-9a-f-]{36}$/.test(attachTo)) return { error: "Choose the work order again." };
    const [wo] = await db
      .select()
      .from(workOrders)
      .where(and(eq(workOrders.id, attachTo), eq(workOrders.orgId, org.id)));
    if (!wo) return { error: "That work order no longer exists. Choose another, or record it as a new one." };
    if (wo.invoiceAmount !== null) return { error: `Work order #${wo.number} already has a bill recorded. Choose another, or record this as a new one.` };
    await db.transaction(async (tx) => {
      await tx.update(workOrders).set(invoice).where(eq(workOrders.id, wo.id));
      await tx.insert(documents).values({ ...doc, workOrderId: wo.id });
      await tx.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, userId: user.id, type: "comment", body: `Recorded an invoice for ${dollars(exact)} (${filename})` });
    });
    revalidatePath("/", "layout");
    return { id: wo.id, number: wo.number };
  }

  if (!description) return { error: "Say what the bill was for." };
  const inBooks = str(fd, "inBooks") === "1";
  const made = await db.transaction(async (tx) => {
    let vendorId: string | null = null;
    if (vendorName) {
      const all = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.orgId, org.id));
      vendorId = all.find((v) => key(v.name) === key(vendorName))?.id ?? null;
      if (!vendorId) {
        const [v] = await tx
          .insert(vendors)
          .values({ orgId: org.id, name: vendorName, trades: trade ? [trade] : [] })
          .returning({ id: vendors.id });
        vendorId = v.id;
      }
    }
    const [{ number }] = await tx
      .update(organizations)
      .set({ nextWorkOrderNumber: sql`${organizations.nextWorkOrderNumber} + 1` })
      .where(eq(organizations.id, org.id))
      .returning({ number: sql<number>`${organizations.nextWorkOrderNumber} - 1` });
    const when = new Date(`${date}T12:00:00Z`);
    const [wo] = await tx
      .insert(workOrders)
      .values({
        orgId: org.id,
        number: Number(number),
        title: description,
        status: "done",
        source: "staff",
        createdById: user.id,
        createdAt: when,
        completedAt: when,
        category: trade,
        vendorId,
        ...invoice,
        invoiceExportedAt: inBooks ? new Date() : null,
        photos: [],
      })
      .returning({ id: workOrders.id, number: workOrders.number });
    await tx.insert(documents).values({ ...doc, workOrderId: wo.id });
    await tx.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, userId: user.id, type: "created", body: `Created from an uploaded invoice (${filename})` });
    return wo;
  });
  revalidatePath("/", "layout");
  return made;
}

/** Throws away an uploaded file that was never recorded as a bill. */
export async function discardBillFile(storedName: string): Promise<void> {
  const { org } = await requireAdmin();
  if (!(await documentExists(org.id, storedName))) return;
  const db = await getDb();
  const [used] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.orgId, org.id), eq(documents.storedName, storedName)))
    .limit(1);
  if (!used) await removeStored(org.id, storedName);
}
