"use server";

import { repairData } from "@/lib/repair-data";
import { isUuid } from "@/lib/asset-lookup";

import { checkBill } from "@/lib/watchdog";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { tradesFor } from "@/lib/constants";
import { isValidDate } from "@/lib/dates";
import { type ActionState, cents, rateLimited, str } from "@/lib/form";
import { readInvoiceFile } from "@/lib/invoice-reader";
import { billTargets } from "@/lib/invoices";
import { dollars } from "@/lib/money";
import { aiConfigured } from "@/lib/nameplate";
import { documentExists, readDocument, removeStored, saveDocument } from "@/lib/uploads";

const { organizations, workOrders, workOrderEvents, vendors, documents, invoiceLines, invoiceLineAssets, assets, inboundFiles, billDrafts, locations } = schema;

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export type BillRow = {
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

export type BillFile =
  | { error: string }
  | { storedName: string; filename: string; message: string | null; rows: (BillRow & { draftId?: string })[] };

const BLANK: BillRow = { vendor: "", invoiceNumber: "", date: "", amount: "", description: "", trade: "", items: [], vendorPhone: "", vendorEmail: "", vendorAddress: "", attachTo: "", duplicate: null, unsure: [] };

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
  const db = await getDb();
  const [f] = await db.select().from(inboundFiles).where(and(eq(inboundFiles.id, id), eq(inboundFiles.orgId, org.id), eq(inboundFiles.status, "new")));
  if (!f) return { error: "That file is no longer waiting." };
  return keepDrafts(org.id, f.id, await readStoredBill(org.id, { storedName: f.storedName, filename: f.filename }));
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
  if (!UUID.test(id) || JSON.stringify(row).length > 200_000) return;
  const db = await getDb();
  await db.update(billDrafts).set({ row, updatedAt: new Date() }).where(and(eq(billDrafts.id, id), eq(billDrafts.orgId, org.id)));
}

/** Throws a waiting line away; the file goes too once no other line or record uses it. */
export async function dropDraft(id: string): Promise<void> {
  const { org } = await requireAdmin();
  if (!UUID.test(id)) return;
  const db = await getDb();
  const [gone] = await db.delete(billDrafts).where(and(eq(billDrafts.id, id), eq(billDrafts.orgId, org.id))).returning();
  if (!gone || gone.inboundId) return;
  const [other] = await db.select({ id: billDrafts.id }).from(billDrafts).where(and(eq(billDrafts.orgId, org.id), eq(billDrafts.storedName, gone.storedName))).limit(1);
  if (!other) await discardBillFile(gone.storedName);
}

async function draftDone(orgId: string, id: string) {
  if (!UUID.test(id)) return;
  const db = await getDb();
  await db.delete(billDrafts).where(and(eq(billDrafts.id, id), eq(billDrafts.orgId, orgId)));
}

/** Throws away a file that came in by email. */
export async function discardInbound(id: string): Promise<void> {
  const { org } = await requireAdmin();
  if (!/^[0-9a-f-]{36}$/.test(id)) return;
  const db = await getDb();
  const [f] = await db.select().from(inboundFiles).where(and(eq(inboundFiles.id, id), eq(inboundFiles.orgId, org.id), eq(inboundFiles.status, "new")));
  if (!f) return;
  await db.update(inboundFiles).set({ status: "discarded" }).where(eq(inboundFiles.id, f.id));
  const [used] = await db.select({ id: documents.id }).from(documents).where(and(eq(documents.orgId, org.id), eq(documents.storedName, f.storedName))).limit(1);
  if (!used) await removeStored(org.id, f.storedName);
  revalidatePath("/invoices", "layout");
}

async function readStoredBill(orgId: string, base: { storedName: string; filename: string }): Promise<BillFile> {
  const org = { id: orgId };
  if (!aiConfigured()) return { ...base, message: null, rows: [BLANK] };
  const stored = await readDocument(org.id, base.storedName);
  if (!stored) return { error: "The file didn't save. Try again." };
  const result = await readInvoiceFile(stored.data, stored.mime);
  if (!result.ok) return { ...base, message: result.reason, rows: [BLANK] };
  if (!result.invoices.length) return { ...base, message: "No invoice could be read in this file. Type the details in, or remove it.", rows: [BLANK] };

  const db = await getDb();
  const [assetRows, vendorRows, targets, billed] = await Promise.all([
    db.select({ id: assets.id, name: assets.name, code: assets.code }).from(assets).where(eq(assets.orgId, org.id)),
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
  const trade = tradesFor(org).find((c) => c === str(fd, "trade")) ?? null;
  const invoiceNumber = str(fd, "invoiceNumber", 60) || null;
  const filename = (str(fd, "filename", 120) || "invoice").replace(/[^\w .()-]/g, "_");
  const invoice = { invoiceAmount: Math.round(exact / 100), invoiceCents: exact, invoiceNumber, invoiceDate: date };
  const doc = { orgId: org.id, kind: "invoice" as const, filename, storedName, mime: stored.mime, size: stored.data.length, uploadedById: user.id };
  const lines = parseItems(str(fd, "items", 200_000));
  if (typeof lines === "string") return { error: lines };
  const db = await getDb();
  // a line can only point at this organisation's equipment
  const owned = lines.some((l) => l.assetIds.length)
    ? new Map((await db.select({ id: assets.id, locationId: assets.locationId }).from(assets).where(eq(assets.orgId, org.id))).map((a) => [a.id, a.locationId]))
    : new Map<string, string | null>();
  ownOnly(lines, owned);
  await ownRooms(lines, org.id);
  // when every line that names a unit names the same one, the whole job is about that unit
  const units = [...new Set(lines.flatMap((l) => l.assetIds))];
  const soleAsset = units.length === 1 ? units[0] : null;

  if (attachTo) {
    if (!/^[0-9a-f-]{36}$/.test(attachTo)) return { error: "Choose the work order again." };
    const [wo] = await db
      .select()
      .from(workOrders)
      .where(and(eq(workOrders.id, attachTo), eq(workOrders.orgId, org.id)));
    if (!wo) return { error: "That work order no longer exists. Choose another, or record it as a new one." };
    if (wo.invoiceAmount !== null) return { error: `Work order #${wo.number} already has a bill recorded. Choose another, or record this as a new one.` };
    await db.transaction(async (tx) => {
      await tx.update(workOrders).set({ ...invoice, assetId: wo.assetId ?? soleAsset }).where(eq(workOrders.id, wo.id));
      await tx.insert(documents).values({ ...doc, workOrderId: wo.id });
      await tx.delete(invoiceLines).where(eq(invoiceLines.workOrderId, wo.id));
      await insertLines(tx, org.id, wo.id, lines);
      await tx.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, userId: user.id, type: "comment", body: `Recorded an invoice for ${dollars(exact)} (${filename})` });
    });
    await db.update(inboundFiles).set({ status: "used" }).where(and(eq(inboundFiles.orgId, org.id), eq(inboundFiles.storedName, storedName)));
    await draftDone(org.id, str(fd, "draftId"));
    await checkBill(org.id, wo.id);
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
          .values({
            orgId: org.id,
            name: vendorName,
            trades: trade ? [trade] : [],
            phone: str(fd, "vendorPhone", 40) || null,
            email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(fd, "vendorEmail", 200)) ? str(fd, "vendorEmail", 200).toLowerCase() : null,
            address: str(fd, "vendorAddress", 300) || null,
          })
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
        assetId: soleAsset,
        locationId: soleAsset ? (owned.get(soleAsset) ?? null) : null,
        vendorId,
        ...invoice,
        invoiceExportedAt: inBooks ? new Date() : null,
        photos: [],
      })
      .returning({ id: workOrders.id, number: workOrders.number });
    await tx.insert(documents).values({ ...doc, workOrderId: wo.id });
    await insertLines(tx, org.id, wo.id, lines);
    await tx.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, userId: user.id, type: "created", body: `Created from an uploaded invoice (${filename})` });
    return wo;
  });
  await db.update(inboundFiles).set({ status: "used" }).where(and(eq(inboundFiles.orgId, org.id), eq(inboundFiles.storedName, storedName)));
  await draftDone(org.id, str(fd, "draftId"));
  await checkBill(org.id, made.id);
  revalidatePath("/", "layout");
  return made;
}

/** What each unit of a line is charged: the amounts given, or an even split. */
const sharesOf = (l: Line) => (l.shareCents ? l.assetIds.map((assetId, i) => ({ assetId, shareCents: l.shareCents![i] })) : evenShares(l.amountCents, l.assetIds));

const lineValues = (l: Line) => ({ roomIds: l.roomIds, assetId: l.assetId, position: l.position, description: l.description, detail: l.detail, quantity: l.quantity, unitCents: l.unitCents, amountCents: l.amountCents });

type Tx = Parameters<Parameters<Awaited<ReturnType<typeof getDb>>["transaction"]>[0]>[0];

/** Saves a bill's lines, and for a line covering several units, each unit's share of it. */
async function insertLines(tx: Tx, orgId: string, workOrderId: string, lines: Line[]) {
  if (!lines.length) return;
  const made = await tx
    .insert(invoiceLines)
    .values(lines.map((l) => ({ ...lineValues(l), orgId, workOrderId })))
    .returning({ id: invoiceLines.id, position: invoiceLines.position });
  const shares = lines.flatMap((l) => {
    if (l.assetIds.length < 2) return [];
    const lineId = made.find((m) => m.position === l.position)!.id;
    return sharesOf(l).map((x) => ({ ...x, orgId, lineId, workOrderId }));
  });
  if (shares.length) await tx.insert(invoiceLineAssets).values(shares);
}

/** Each unit's even share of an amount. The odd cents left over go to the first units, so the shares add up exactly. */
function evenShares(amountCents: number | null, assetIds: string[]) {
  const each = amountCents === null ? null : Math.floor(amountCents / assetIds.length);
  const extra = amountCents === null ? 0 : amountCents - each! * assetIds.length;
  return assetIds.map((assetId, i) => ({ assetId, shareCents: each === null ? null : each + (i < extra ? 1 : 0) }));
}

/** Drops any room that isn't this organisation's. */
async function ownRooms(lines: Line[], orgId: string) {
  if (!lines.some((l) => l.roomIds.length)) return;
  const db = await getDb();
  const mine = new Set((await db.select({ id: locations.id }).from(locations).where(eq(locations.orgId, orgId))).map((r) => r.id));
  for (const l of lines) l.roomIds = l.roomIds.filter((id) => mine.has(id));
}

/** Drops any unit that isn't this organisation's. A split that named one goes back to even. */
function ownOnly(lines: Line[], owned: Map<string, unknown>) {
  for (const l of lines) {
    const mine = l.assetIds.filter((a) => owned.has(a));
    if (mine.length !== l.assetIds.length) l.shareCents = null;
    l.assetIds = mine;
    l.assetId = mine.length === 1 ? mine[0] : null;
  }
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

type Line = {
  id: string | null;
  assetId: string | null;
  assetIds: string[];
  roomIds: string[];
  /** each unit's cents, in the order of assetIds, when the split is not even */
  shareCents: number[] | null;
  position: number;
  description: string;
  detail: string | null;
  quantity: number | null;
  unitCents: number | null;
  amountCents: number | null;
};

const BAD_NUMBER = "One of the line items has a number that isn't understood.";

/** The line items a review form posts, as JSON. A sentence instead when something in them is wrong. */
function parseItems(json: string): Line[] | string {
  if (!json) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: Line[] = [];
  const num = (v: unknown): number | null | undefined => {
    const s = String(v ?? "").replace(/[$,\s]/g, "");
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) && Math.abs(n) < 20_000_000 ? n : undefined;
  };
  for (const r of raw.slice(0, 60)) {
    if (!r || typeof r !== "object") continue;
    const i = r as Record<string, unknown>;
    const description = String(i.description ?? "").trim().slice(0, 300);
    const quantity = num(i.quantity);
    const unit = num(i.unit);
    const amount = num(i.amount);
    if (quantity === undefined || unit === undefined || amount === undefined) return BAD_NUMBER;
    if (!description && amount === null) continue;
    const one = /^[0-9a-f-]{36}$/.test(String(i.assetId ?? "")) ? String(i.assetId) : null;
    const many = Array.isArray(i.assetIds) ? [...new Set(i.assetIds.map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)))].slice(0, 300) : [];
    const assetIds = many.length ? many : one ? [one] : [];
    const amountCents = amount === null ? null : Math.round(amount * 100);
    const name = description || `line ${out.length + 1}`;
    let shareCents: number[] | null = null;
    if (assetIds.length > 1 && i.shares && typeof i.shares === "object") {
      const given = i.shares as Record<string, unknown>;
      const each = assetIds.map((id) => num(given[id]));
      if (each.some((c) => c === undefined)) return BAD_NUMBER;
      if (each.some((c) => (c ?? 0) < 0)) return `“${name}”: a unit's amount can't be less than zero.`;
      if (amountCents === null) return `“${name}”: enter the line's amount before setting each unit's amount.`;
      shareCents = each.map((c) => Math.round((c ?? 0) * 100));
      const sum = shareCents.reduce((a, b) => a + b, 0);
      if (sum !== amountCents) return `“${name}”: the unit amounts add up to ${dollars(sum)}, but the line is ${dollars(amountCents)}.`;
    }
    out.push({
      id: /^[0-9a-f-]{36}$/.test(String(i.id ?? "")) ? String(i.id) : null,
      assetId: assetIds.length === 1 ? assetIds[0] : null,
      assetIds,
      roomIds: Array.isArray(i.roomIds) ? [...new Set(i.roomIds.map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)))].slice(0, 200) : [],
      shareCents,
      position: out.length,
      description: description || "(no description)",
      detail: String(i.detail ?? "").trim().slice(0, 1000) || null,
      quantity,
      unitCents: unit === null ? null : Math.round(unit * 100),
      amountCents,
    });
  }
  return out;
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

// Preview only. Use the same validation and cent allocation as saving a bill.
export async function checkRepairDraft(
  json: string,
  job: string,
  total: string,
): Promise<{ error?: string; units?: import("@/lib/repair").Snapshot[] }> {
  const { org, hidden } = await requireAdmin();
  if (hidden.some((t) => ["assets", "work-orders", "invoices"].includes(t)))
    return { error: "Equipment history unavailable." };
  if (typeof json !== "string" || json.length > 200000 || typeof job !== "string" || typeof total !== "string")
    return { error: "Check the invoice." };
  const lines = parseItems(json);
  if (typeof lines === "string") return { error: lines };
  const ids = new Set(lines.flatMap((l) => l.assetIds));
  let fallback: string | undefined;
  if (job) {
    if (!isUuid(job)) return { error: "Choose a work order." };
    const db = await getDb();
    const [wo] = await db
      .select({ asset: workOrders.assetId })
      .from(workOrders)
      .where(and(eq(workOrders.orgId, org.id), eq(workOrders.id, job)));
    if (!wo) return { error: "Choose a work order." };
    if (!ids.size && wo.asset) {
      fallback = wo.asset;
      ids.add(fallback);
    }
  }
  if (!ids.size) return { error: "Choose equipment on a line or link a work order with equipment." };
  const units = await repairData(org, [...ids], job || undefined);
  if (units.length !== ids.size) return { error: "Choose active equipment for the comparison." };
  for (const u of units) {
    u.current = lines.flatMap((l) => {
      const part = sharesOf(l).find((s) => s.assetId === u.id);
      return part || fallback === u.id
        ? [{ label: l.description, cents: part ? part.shareCents : l.amountCents, confirmed: false }]
        : [];
    });
    if (!lines.length && fallback === u.id) {
      const amount = Number(total.replace(/[$,\s]/g, ""));
      if (amount > 0 && Number.isFinite(amount))
        u.current = [{ label: "Bill total", cents: Math.round(amount * 100), confirmed: false }];
    }
  }
  return { units };
}
