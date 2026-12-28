"use server";

import { lineValues, ownOnly, ownRooms, parseItems, recordBill, sharesOf } from "@/lib/bill-record";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { type ActionState, rateLimited, str } from "@/lib/form";
import { readStoredBill } from "@/lib/bill-extraction";
import { readWaitingInvoice } from "@/lib/invoice-intake";
import { dollars } from "@/lib/money";
import { documentExists, removeStored, saveDocument } from "@/lib/uploads";

const { workOrders, workOrderEvents, documents, invoiceLines, invoiceLineAssets, assets, inboundFiles, billDrafts } = schema;

export type BillRow = {
  kind?: "invoice" | "quote" | "unknown";
  scope?: "service" | "work" | "unknown";
  workOrderNumber?: number | null;
  subject?: string | null;
  sourceFilename?: string;
  reason?: string;
  vendor: string;
  invoiceNumber: string;
  date: string;
  amount: string;
  description: string;
  trade: string;
  items: BillItem[];
  /** the vendor's own details as printed, used when the vendor is new */
  vendorPhone: string;
  vendorEmail: string;
  vendorAddress: string;
  /** id of an existing work order this bill looks like it belongs to, or "" */
  attachTo: string;
  /** set when a bill like this is already recorded */
  duplicate: string | null;
  unsure: string[];
};

export type BillItem = {
  description: string;
  detail: string;
  quantity: string;
  unit: string;
  amount: string;
  /** equipment this line is for: an asset id, or "" */
  assetId: string;
  /** every unit this line covers, when it is more than the one above */
  assetIds?: string[];
  /** what the bill called the equipment, shown when no asset matched */
  unitName: string;
  /** each unit's own amount, when the line is not split evenly */
  shares?: Record<string, string>;
  /** the rooms this line's work was done in */
  roomIds?: string[];
  /** the saved line this is, when a recorded bill is being edited */
  id?: string;
};

export type BillFile =
  | { error: string }
  | { storedName: string; filename: string; message: string | null; rows: (BillRow & { draftId?: string })[] };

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
  return keepDrafts(org.id, null, await readStoredBill(org.id, { storedName: file.storedName, filename: file.filename }));
}

/** Reads a file that came in by email, ready to check like an uploaded one. */
export async function readInbound(id: string): Promise<BillFile> {
  const { org } = await requireAdmin();
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: "That file is no longer waiting." };
  if (await rateLimited("bills", 300, 60 * 60 * 1000)) return { error: "That's a lot of files in one hour. Try again shortly." };
  return readWaitingInvoice(org.id, id);
}

/** Saves each line that was read, so it is still there if the page is closed before it's recorded. */
async function keepDrafts(orgId: string, inboundId: string | null, read: BillFile): Promise<BillFile> {
  if ("error" in read) return read;
  const db = await getDb();
  const made = await db
    .insert(billDrafts)
    .values(read.rows.map((row) => ({ orgId, storedName: read.storedName, filename: read.filename, inboundId, message: read.message, row })))
    .returning({ id: billDrafts.id });
  return { ...read, rows: read.rows.map((r, i) => ({ ...r, draftId: made[i]?.id })) };
}

const UUID = /^[0-9a-f-]{36}$/;

/** Keeps the edits made to a line that hasn't been recorded yet. */
export async function updateDraft(id: string, row: BillRow): Promise<void> {
  const { org } = await requireAdmin();
  if (!UUID.test(id) || !row || !Array.isArray(row.items) || JSON.stringify(row).length > 200_000) return;
  if ([row.vendor, row.date, row.amount, row.invoiceNumber, row.attachTo, row.description].some(v => typeof v !== "string")) return;
  if (row.items.some(i => !i || typeof i.description !== "string" || typeof i.amount !== "string")) return;
  const db = await getDb();
  const where = and(eq(billDrafts.id, id), eq(billDrafts.orgId, org.id));
  const [draft] = await db.select({ row: billDrafts.row }).from(billDrafts).where(where);
  if (!draft) return;
  // Edits can correct totals, type and match, never the source evidence.
  const { workOrderNumber, subject, sourceFilename, reason, unsure, duplicate } = draft.row;
  const sameMatch = row.attachTo === draft.row.attachTo && row.vendor === draft.row.vendor && row.kind === draft.row.kind;
  await db.update(billDrafts).set({
    row: { ...row, workOrderNumber, subject, sourceFilename, reason: sameMatch ? reason : "", unsure, duplicate },
    updatedAt: new Date(),
  }).where(where);
}

/** Throws a waiting line away; the file goes too once no other line or record uses it. */
export async function dropDraft(id: string): Promise<void> {
  const { org } = await requireAdmin();
  if (!UUID.test(id)) return;
  const db = await getDb();
  const unused = await db.transaction(async tx => {
    await tx.select({ id: schema.organizations.id }).from(schema.organizations).where(eq(schema.organizations.id, org.id)).for("update");
    const [gone] = await tx.delete(billDrafts).where(and(eq(billDrafts.id, id), eq(billDrafts.orgId, org.id))).returning();
    if (!gone) return;
    const [other] = await tx.select({ id: billDrafts.id }).from(billDrafts)
      .where(and(eq(billDrafts.orgId, org.id), eq(billDrafts.storedName, gone.storedName))).limit(1);
    if (other) return;
    if (gone.inboundId) await tx.update(inboundFiles).set({ status: "discarded", readingAt: null })
      .where(and(eq(inboundFiles.id, gone.inboundId), eq(inboundFiles.orgId, org.id), eq(inboundFiles.status, "new")));
    return gone.storedName;
  });
  if (unused) await discardBillFile(unused);
  revalidatePath("/invoices", "layout");
}

/** Throws away a file that came in by email. */
export async function discardInbound(id: string): Promise<void> {
  const { org } = await requireAdmin();
  if (!/^[0-9a-f-]{36}$/.test(id)) return;
  const db = await getDb();
  const f = await db.transaction(async tx => {
    const where = and(eq(inboundFiles.id, id), eq(inboundFiles.orgId, org.id), eq(inboundFiles.status, "new"));
    const [file] = await tx.select().from(inboundFiles).where(where).for("update");
    if (!file) return;
    const [draft] = await tx.select({ id: billDrafts.id }).from(billDrafts)
      .where(and(eq(billDrafts.orgId, org.id), eq(billDrafts.inboundId, id))).limit(1);
    if (draft) return;
    await tx.update(inboundFiles).set({ status: "discarded", readingAt: null }).where(where);
    return file;
  });
  if (!f) return;
  const [used] = await db.select({ id: documents.id }).from(documents).where(and(eq(documents.orgId, org.id), eq(documents.storedName, f.storedName))).limit(1);
  if (!used) await removeStored(org.id, f.storedName);
  revalidatePath("/invoices", "layout");
}

export type BillSaved = { error: string } | { id: string; number: number };

export async function saveBill(fd: FormData): Promise<BillSaved> {
  const result = await recordBill(await requireAdmin(), fd);
  if ("id" in result) revalidatePath("/", "layout");
  return result;
}

/** Replaces the lines of a bill that is already recorded: amounts, wording, units and how each is split. */
export async function saveInvoiceLines(workOrderId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  if (!/^[0-9a-f-]{36}$/.test(workOrderId)) return { error: "That work order is no longer there." };
  const lines = parseItems(str(fd, "items", 200_000));
  if (typeof lines === "string") return { error: lines };
  const db = await getDb();
  const [wo] = await db.select().from(workOrders).where(and(eq(workOrders.id, workOrderId), eq(workOrders.orgId, org.id)));
  if (!wo) return { error: "That work order is no longer there." };
  if (wo.invoiceAmount === null) return { error: "Record the invoice total first, then add its lines." };
  const owned = new Map((await db.select({ id: assets.id }).from(assets).where(eq(assets.orgId, org.id))).map((a) => [a.id, true]));
  ownOnly(lines, owned);
  await ownRooms(lines, org.id);
  const sum = lines.reduce((t, l) => t + (l.amountCents ?? 0), 0);
  const setTotal = fd.get("setTotal") === "1" && lines.length > 0 && sum >= 0;
  await db.transaction(async (tx) => {
    const had = await tx.select({ id: invoiceLines.id }).from(invoiceLines).where(eq(invoiceLines.workOrderId, wo.id));
    const kept = lines.filter((l) => l.id && had.some((h) => h.id === l.id));
    const gone = had.filter((h) => !kept.some((l) => l.id === h.id)).map((h) => h.id);
    await tx.delete(invoiceLineAssets).where(eq(invoiceLineAssets.workOrderId, wo.id));
    if (gone.length) await tx.delete(invoiceLines).where(inArray(invoiceLines.id, gone));
    for (const l of kept) await tx.update(invoiceLines).set(lineValues(l)).where(eq(invoiceLines.id, l.id!));
    const fresh = lines.filter((l) => !kept.includes(l));
    const made = fresh.length
      ? await tx
          .insert(invoiceLines)
          .values(fresh.map((l) => ({ ...lineValues(l), orgId: org.id, workOrderId: wo.id })))
          .returning({ id: invoiceLines.id, position: invoiceLines.position })
      : [];
    const shares = lines.flatMap((l) => {
      if (l.assetIds.length < 2) return [];
      const lineId = l.id && kept.includes(l) ? l.id : made.find((m) => m.position === l.position)!.id;
      return sharesOf(l).map((x) => ({ ...x, orgId: org.id, lineId, workOrderId: wo.id }));
    });
    if (shares.length) await tx.insert(invoiceLineAssets).values(shares);
    if (setTotal) await tx.update(workOrders).set({ invoiceCents: sum, invoiceAmount: Math.round(sum / 100) }).where(eq(workOrders.id, wo.id));
    await tx.insert(workOrderEvents).values({
      orgId: org.id,
      workOrderId: wo.id,
      userId: user.id,
      type: "status",
      body: `Edited the invoice lines${setTotal && sum !== (wo.invoiceCents ?? wo.invoiceAmount! * 100) ? ` and set the total to ${dollars(sum)}` : ""}`,
    });
  });
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}

/** Throws away an uploaded file that was never recorded as a bill. */
export async function discardBillFile(storedName: string): Promise<void> {
  const { org } = await requireAdmin();
  if (!(await documentExists(org.id, storedName))) return;
  const db = await getDb();
  if (await db.$count(billDrafts, and(eq(billDrafts.orgId, org.id), eq(billDrafts.storedName, storedName)))) return;
  if (await db.$count(inboundFiles, and(eq(inboundFiles.orgId, org.id), eq(inboundFiles.storedName, storedName), eq(inboundFiles.status, "new")))) return;
  const [used] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.orgId, org.id), eq(documents.storedName, storedName)))
    .limit(1);
  if (!used) await removeStored(org.id, storedName);
}
