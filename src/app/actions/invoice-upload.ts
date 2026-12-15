"use server";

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

const { organizations, workOrders, workOrderEvents, vendors, documents, invoiceLines, invoiceLineAssets, assets } = schema;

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
  | { storedName: string; filename: string; message: string | null; rows: BillRow[] };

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
  const base = { storedName: file.storedName, filename: file.filename };
  if (!aiConfigured()) return { ...base, message: null, rows: [BLANK] };
  const stored = await readDocument(org.id, file.storedName);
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
  if (lines === null) return { error: "One of the line items has a number that isn't understood." };
  const db = await getDb();
  // a line can only point at this organisation's equipment
  const owned = lines.some((l) => l.assetIds.length)
    ? new Map((await db.select({ id: assets.id, locationId: assets.locationId }).from(assets).where(eq(assets.orgId, org.id))).map((a) => [a.id, a.locationId]))
    : new Map<string, string | null>();
  for (const l of lines) {
    l.assetIds = l.assetIds.filter((a) => owned.has(a));
    l.assetId = l.assetIds.length === 1 ? l.assetIds[0] : null;
  }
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
  revalidatePath("/", "layout");
  return made;
}

/** Saves a bill's lines, and for a line covering several units, each unit's even share of it. */
async function insertLines(tx: Pick<Awaited<ReturnType<typeof getDb>>, "insert">, orgId: string, workOrderId: string, lines: Line[]) {
  if (!lines.length) return;
  const made = await tx
    .insert(invoiceLines)
    .values(lines.map(({ assetIds: _ids, ...l }) => ({ ...l, orgId, workOrderId })))
    .returning({ id: invoiceLines.id, position: invoiceLines.position });
  const shares = lines.flatMap((l) => {
    if (l.assetIds.length < 2) return [];
    const lineId = made.find((m) => m.position === l.position)!.id;
    return evenShares(l.amountCents, l.assetIds).map((x) => ({ ...x, orgId, lineId, workOrderId }));
  });
  if (shares.length) await tx.insert(invoiceLineAssets).values(shares);
}

/** Each unit's even share of an amount. The odd cents left over go to the first units, so the shares add up exactly. */
function evenShares(amountCents: number | null, assetIds: string[]) {
  const each = amountCents === null ? null : Math.floor(amountCents / assetIds.length);
  const extra = amountCents === null ? 0 : amountCents - each! * assetIds.length;
  return assetIds.map((assetId, i) => ({ assetId, shareCents: each === null ? null : each + (i < extra ? 1 : 0) }));
}

/** Changes which units a saved invoice line is for. */
export async function setLineUnits(lineId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  if (!/^[0-9a-f-]{36}$/.test(lineId)) return { error: "That line is no longer there." };
  let raw: unknown = [];
  try {
    raw = JSON.parse(str(fd, "assetIds", 20000) || "[]");
  } catch {}
  const asked = Array.isArray(raw) ? [...new Set(raw.map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)))].slice(0, 300) : [];
  const db = await getDb();
  const [line] = await db.select().from(invoiceLines).where(and(eq(invoiceLines.id, lineId), eq(invoiceLines.orgId, org.id)));
  if (!line) return { error: "That line is no longer there." };
  const ids = asked.length ? (await db.select({ id: assets.id }).from(assets).where(and(eq(assets.orgId, org.id), inArray(assets.id, asked)))).map((a) => a.id) : [];
  await db.transaction(async (tx) => {
    await tx.delete(invoiceLineAssets).where(eq(invoiceLineAssets.lineId, line.id));
    await tx.update(invoiceLines).set({ assetId: ids.length === 1 ? ids[0] : null }).where(eq(invoiceLines.id, line.id));
    if (ids.length > 1)
      await tx.insert(invoiceLineAssets).values(evenShares(line.amountCents, ids).map((x) => ({ ...x, orgId: org.id, lineId: line.id, workOrderId: line.workOrderId })));
  });
  revalidatePath("/", "layout");
  return { ok: ids.length === 0 ? "Saved. Not tied to a unit." : ids.length === 1 ? "Saved." : `Saved. Split across ${ids.length} units.` };
}

type Line = { assetId: string | null; assetIds: string[]; position: number; description: string; detail: string | null; quantity: number | null; unitCents: number | null; amountCents: number | null };

/** The line items a review form posts, as JSON. Null when a number in them is not a number. */
function parseItems(json: string): Line[] | null {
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
    if (quantity === undefined || unit === undefined || amount === undefined) return null;
    if (!description && amount === null) continue;
    const one = /^[0-9a-f-]{36}$/.test(String(i.assetId ?? "")) ? String(i.assetId) : null;
    const many = Array.isArray(i.assetIds) ? [...new Set(i.assetIds.map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)))].slice(0, 300) : [];
    out.push({
      assetId: many.length ? null : one,
      assetIds: many.length ? many : one ? [one] : [],
      position: out.length,
      description: description || "(no description)",
      detail: String(i.detail ?? "").trim().slice(0, 1000) || null,
      quantity,
      unitCents: unit === null ? null : Math.round(unit * 100),
      amountCents: amount === null ? null : Math.round(amount * 100),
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
