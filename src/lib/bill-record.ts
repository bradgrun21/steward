import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Session } from "./auth";
import type { BillRow, BillSaved } from "@/app/actions/invoice-upload";
import { tradesFor } from "./constants";
import { str, cents } from "./form";
import { dollars } from "./money";
import { isValidDate } from "./dates";
import { readDocument } from "./uploads";
import { billTargets } from "./invoices";
import { billLocation, duplicateEvidence } from "./bill-decisions";
import { reviewBill, vendorKey } from "./bill-review";
import { refreshBillRows } from "./bill-extraction";
import { checkBill } from "./watchdog";

const { organizations, workOrders, workOrderEvents, vendors, documents, invoiceLines, invoiceLineAssets, assets, inboundFiles, billDrafts, locations } = schema;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/** Records one reviewed bill: on an existing work order, or as a new finished one. */
export async function recordBill({ org, user }: Session, fd: FormData): Promise<BillSaved> {
  if (user.role !== "admin" || str(fd, "approved") !== "1") return { error: "Administrator approval is required." };
  const id = str(fd, "draftId");
  if (!uuid.test(id)) return { error: "Reopen the invoice inbox to review this draft." };
  const kind = str(fd, "kind");
  if (kind !== "invoice" && kind !== "quote") return { error: "Choose invoice or quote." };
  const scope = str(fd, "scope");
  if (scope !== "work" && scope !== "service" && scope !== "unknown") return { error: "Check the type of work." };
  const storedName = str(fd, "storedName");
  const stored = await readDocument(org.id, storedName);
  if (!stored) return { error: "The uploaded file is no longer there. Remove this line and add the file again." };
  const exact = cents(fd, "amount");
  if (exact === null) return { error: "Enter the amount, like 385.00." };
  const date = str(fd, "date");
  if ((kind === "invoice" || date) && !isValidDate(date)) return { error: "Enter the invoice date." };
  const attachTo = str(fd, "attachTo");
  const description = str(fd, "description", 200);
  const vendorName = str(fd, "vendor", 120);
  const trade = tradesFor(org).find((c) => c === str(fd, "trade")) ?? null;
  const invoiceNumber = str(fd, "invoiceNumber", 60) || null;
  if (attachTo && !uuid.test(attachTo)) return { error: "Select the work order again." };
  if (!attachTo && (kind === "quote" || str(fd, "newOrder") !== "1"))
    return { error: "Select a work order before approval." };
  if (!attachTo && !description) return { error: "Say what the bill was for." };
  const answer = str(fd, "accounting");
  const accounting = answer === "yes" || answer === "no" ? answer : null;
  if (kind === "invoice" && !accounting) return { error: "Confirm whether this invoice is already in accounting." };
  const override = str(fd, "locationOverride");
  if (attachTo && str(fd,"newOrder") === "1") return { error: "Choose either an existing order or a new one." };
  const invoice = { invoiceAmount: Math.round(exact / 100), invoiceCents: exact, invoiceNumber, invoiceDate: date, invoiceAccounting: accounting, invoiceExportedAt: null } as const;
  const lines = parseItems(str(fd, "items", 200_000));
  if (typeof lines === "string") return { error: lines };
  const db = await getDb();
  const result = await db.transaction(async (tx): Promise<BillSaved> => {
    // Serialize approvals per client so two reviewers (or separate forwards)
    // cannot both record the same draft or silently replace a posted invoice.
    await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, org.id)).for("update");
    const [draft] = await tx.select().from(billDrafts).where(and(
      eq(billDrafts.id, id), eq(billDrafts.orgId, org.id), eq(billDrafts.storedName, storedName),
    )).for("update");
    if (!draft) return { error: "This draft was already handled. Refresh the inbox." };
    if (str(fd,"revision") !== String(draft.revision)) return { error: "This draft changed. Reload and check the latest choices." };
    const locationMap = new Map((await tx.select({ id: locations.id, name: locations.name }).from(locations)
      .where(eq(locations.orgId, org.id))).map(l => [l.id,l.name]));
    const owned = new Map((await tx.select({ id: assets.id, locationId: assets.locationId }).from(assets)
      .where(eq(assets.orgId, org.id))).map(a => [a.id, a.locationId]));
    if (lines.some(l => l.roomIds.some(id => !locationMap.has(id)) || l.assetIds.some(id => !owned.has(id))))
      return { error: "A room or equipment selection is no longer available. Check the lines." };
    const units = [...new Set(lines.flatMap(l => l.assetIds))];
    const soleAsset = units.length === 1 ? units[0] : null;
    const place = billLocation(lines,owned);
    const multiple = !attachTo && override === "multiple";
    if (!attachTo && ((place.ambiguous && !override) || (multiple && !place.ambiguous) ||
        (override && !multiple && !locationMap.has(override))))
      return { error: "Review the locations and choose a primary location or Multiple locations." };
    const locationId = multiple ? null : override || place.suggested || null;
    if (!attachTo && !override && fd.has("suggestedLocation") && str(fd,"suggestedLocation") !== place.suggested)
      return { error: "The suggested location changed. Refresh and review the location." };
    const existing = attachTo ? (await tx.select().from(workOrders)
      .where(and(eq(workOrders.id, attachTo), eq(workOrders.orgId, org.id))).for("update"))[0] : undefined;
    if (existing && kind === "invoice" && (existing.invoiceAmount !== null || existing.invoiceCents !== null))
      return { error: `Work order #${existing.number} already has a bill. Its charges have been preserved.` };
    const target = attachTo ? (await billTargets(org.id, tx)).find(t => t.id === attachTo) : undefined;
    if (attachTo && (!existing || !target)) return { error: "This work order is no longer available. Check the match." };

    // Trust the saved source and live costs. Rebuild editable fields from the
    // exact submission, even if it beat the debounced draft update.
    const source = draft.row as unknown as BillRow;
    const [row] = await refreshBillRows(org.id, [{
      ...source, kind, scope, attachTo, amount: (exact / 100).toFixed(2), invoiceNumber: invoiceNumber ?? "",
      vendor: vendorName, date, trade: trade ?? "", description,
      items: lines.map(l => ({ description: l.description, detail: l.detail ?? "", quantity: String(l.quantity ?? ""),
        unit: l.unitCents === null ? "" : (l.unitCents / 100).toFixed(2),
        amount: l.amountCents === null ? "" : (l.amountCents / 100).toFixed(2), assetId: l.assetId ?? "", unitName: "" })),
    }], tx, [draft.id]);
    const { flags } = reviewBill(row, target);
    const reason = str(fd, "reviewReason", 320);
    if (row.duplicate && (str(fd,"duplicateEvidence",100000) !== duplicateEvidence(row) ||
        str(fd,"keepBoth") !== "1" || !reason)) {
      return { error: "Compare the possible duplicate again before keeping both." };
    }
    if (JSON.stringify(flags) !== str(fd, "reviewFlags", 12000)) {
      return { error: "The checks changed. Refresh and review the current amounts before approving." };
    }
    if (flags.length && !reason) return { error: "Choose why these differences are acceptable before approving." };
    const audit = flags.length ? "\nReviewed differences: " + flags.join(" ") + "\nReason: " + reason +
      (row.duplicate ? " Kept both after comparing " + row.matches?.map(m => m.order ? "#"+m.order : m.filename).join(", ") : "") : "";
    const filename = draft.filename;
    const doc = { orgId: org.id, filename, storedName, mime: stored.mime, size: stored.data.length, uploadedById: user.id };
    let wo: { id: string; number: number };
    if (existing) {
      wo = { id: existing.id, number: existing.number };
      if (kind === "invoice") {
        await tx.update(workOrders).set({ ...invoice, invoiceRevision: existing.invoiceRevision + 1, assetId: existing.assetId ?? soleAsset })
          .where(and(eq(workOrders.id, wo.id), eq(workOrders.orgId, org.id)));
        await tx.delete(invoiceLines).where(and(eq(invoiceLines.workOrderId, wo.id), eq(invoiceLines.orgId, org.id)));
      }
    } else {
      let vendorId: string | null = null;
      if (vendorName) {
        const all = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.orgId, org.id));
        vendorId = all.find((v) => vendorKey(v.name) === vendorKey(vendorName))?.id ?? null;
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
      const [created] = await tx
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
          locationId,
          invoiceMultipleLocations: multiple,
          vendorId,
          ...invoice,
          photos: [],
        })
        .returning({ id: workOrders.id, number: workOrders.number });
      wo = created;
    }
    const detail = [invoiceNumber, date, filename].filter(Boolean).join(" · ");
    let entry: string;
    if (kind === "quote") {
      await tx.insert(documents).values({ ...doc, workOrderId: wo.id, kind: "other", quoteCents: exact, quoteScope: scope });
      entry = `Filed a quote for ${dollars(exact)} (${detail}). For comparison only. No work or charges authorized.`;
    } else {
      await tx.insert(documents).values({ ...doc, workOrderId: wo.id, kind: "invoice", invoiceFingerprint: source.fingerprint ?? null });
      await insertLines(tx, org.id, wo.id, lines);
      entry = `${existing ? "Recorded an invoice" : "Created from an invoice"} for ${dollars(exact)} (${detail}).`;
      entry += accounting === "yes" ? " Already in accounting. Excluded from export." : " Include in next accounting export.";
      if (multiple) entry += " Multiple locations.";
      if (existing?.locationId && place.options.length && place.options.some(id => id !== existing.locationId))
        entry += " Different invoice locations retained on the lines. Work-order location unchanged.";
      // Keep the same acknowledged exception from reopening in the nightly
      // bill checks. Leave unrelated alerts and any prior decisions intact.
      const acknowledged: { kind: "bill_duplicate" | "bill_over_limit"; title: string }[] = [];
      if (row.duplicate) acknowledged.push({ kind: "bill_duplicate", title: row.duplicate });
      if (target?.nteCents != null && exact > target.nteCents) {
        acknowledged.push({ kind: "bill_over_limit", title: `#${wo.number} exceeded its limit by ${dollars(exact - target.nteCents)}` });
      }
      if (acknowledged.length && reason) {
        await tx.insert(schema.suggestions).values(acknowledged.map(item => ({
          ...item, orgId: org.id, workOrderId: wo.id, resolvedById: user.id, resolvedAt: new Date(),
          status: "dismissed" as const, detail: reason,
        }))).onConflictDoNothing();
      }
    }
    await tx.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, userId: user.id,
      type: existing ? "comment" : "created", body: entry + audit });
    await tx.delete(billDrafts).where(and(eq(billDrafts.orgId, org.id), eq(billDrafts.id, draft.id)));
    if (draft.inboundId) {
      const [remaining] = await tx.select({ id: billDrafts.id }).from(billDrafts).where(and(
        eq(billDrafts.orgId,org.id),eq(billDrafts.inboundId,draft.inboundId))).limit(1);
      await tx.update(inboundFiles).set({ status: remaining ? "new" : kind === "quote" ? "filed" : "used",
        recordedCount: sql`${inboundFiles.recordedCount} + 1` }).where(and(
        eq(inboundFiles.orgId, org.id), eq(inboundFiles.id, draft.inboundId), eq(inboundFiles.storedName, storedName),
      ));
    }
    return wo;
  });
  if ("id" in result && kind === "invoice") await checkBill(org.id, result.id);
  return result;
}

/** What each unit of a line is charged: the amounts given, or an even split. */
export const sharesOf = (l: Line) => (l.shareCents ? l.assetIds.map((assetId, i) => ({ assetId, shareCents: l.shareCents![i] })) : evenShares(l.amountCents, l.assetIds));

export const lineValues = (l: Line) => ({ roomIds: l.roomIds, assetId: l.assetId, position: l.position, description: l.description, detail: l.detail, quantity: l.quantity, unitCents: l.unitCents, amountCents: l.amountCents });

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
export async function ownRooms(lines: Line[], orgId: string) {
  if (!lines.some((l) => l.roomIds.length)) return;
  const db = await getDb();
  const mine = new Set((await db.select({ id: locations.id }).from(locations).where(eq(locations.orgId, orgId))).map((r) => r.id));
  for (const l of lines) l.roomIds = l.roomIds.filter((id) => mine.has(id));
}

/** Drops any unit that isn't this organisation's. A split that named one goes back to even. */
export function ownOnly(lines: Line[], owned: Map<string, unknown>) {
  for (const l of lines) {
    const mine = l.assetIds.filter((a) => owned.has(a));
    if (mine.length !== l.assetIds.length) l.shareCents = null;
    l.assetIds = mine;
    l.assetId = mine.length === 1 ? mine[0] : null;
  }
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
export function parseItems(json: string): Line[] | string {
  if (!json) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return "The line items could not be read. Check them again.";
  }
  if (!Array.isArray(raw) || raw.length > 60) return "Check the invoice lines before saving.";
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
