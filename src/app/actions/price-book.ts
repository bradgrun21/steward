"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireSiteAdmin } from "@/lib/auth";
import { isValidDate, todayIn } from "@/lib/dates";
import { cents as centsField, oneOf, rateLimited, str, type ActionState } from "@/lib/form";
import { openLines, suggestMatches, type SuggestResult } from "@/lib/price-book";
import { PRICE_SOURCES, PRICE_UNITS, type PriceUnit } from "@/lib/price-units";

const { priceItems, pricePoints, invoiceLines, workOrders, organizations, vendors } = schema;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The price book belongs to the site administrator's own organisation, whichever client they have open.
async function owner() {
  const s = await requireSiteAdmin();
  return { ...s, homeId: s.home?.id ?? s.org.id, tz: (s.home ?? s.org).timezone };
}

async function ownItem(homeId: string, id: string) {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const [item] = await db.select().from(priceItems).where(and(eq(priceItems.id, id), eq(priceItems.orgId, homeId)));
  return item ?? null;
}

function itemFields(fd: FormData): { trade: string; name: string; unit: PriceUnit; notes: string | null } | string {
  const trade = str(fd, "trade", 60);
  const name = str(fd, "name", 120);
  if (!name) return "Give the item a name, like “AC unit check, rooftop”.";
  if (!trade) return "Choose or type a trade.";
  return { trade, name, unit: oneOf(fd, "unit", PRICE_UNITS, "job"), notes: str(fd, "notes", 500) || null };
}

export async function saveItem(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { homeId } = await owner();
  const v = itemFields(fd);
  if (typeof v === "string") return { error: v };
  const db = await getDb();
  const same = await db.select({ id: priceItems.id, name: priceItems.name }).from(priceItems).where(eq(priceItems.orgId, homeId));
  if (same.some((x) => x.id !== id && x.name.trim().toLowerCase() === v.name.toLowerCase())) return { error: "There is already an item with that name." };
  if (id) {
    if (!(await ownItem(homeId, id))) return { error: "That item no longer exists." };
    await db.update(priceItems).set(v).where(eq(priceItems.id, id));
    revalidatePath("/price-book", "layout");
    return { ok: "Saved" };
  }
  const [made] = await db.insert(priceItems).values({ ...v, orgId: homeId }).returning({ id: priceItems.id });
  const first = centsField(fd, "amount");
  if (first !== null && first > 0) {
    await db.insert(pricePoints).values({
      orgId: homeId,
      itemId: made.id,
      cents: first,
      vendorName: str(fd, "vendor", 120) || null,
      source: oneOf(fd, "source", PRICE_SOURCES, "rate_card"),
      pricedOn: todayIn((await owner()).tz),
    });
  }
  revalidatePath("/price-book", "layout");
  return { ok: `Added ${v.name}` };
}

export async function deleteItem(id: string) {
  const { homeId } = await owner();
  const db = await getDb();
  if (await ownItem(homeId, id)) await db.delete(priceItems).where(eq(priceItems.id, id));
  revalidatePath("/price-book", "layout");
  redirect("/price-book");
}

export async function addPoint(itemId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { homeId, tz } = await owner();
  if (!(await ownItem(homeId, itemId))) return { error: "That item no longer exists." };
  const amount = centsField(fd, "amount");
  if (amount === null || amount <= 0) return { error: "Enter the price, like 185.00." };
  const date = str(fd, "date") || todayIn(tz);
  if (!isValidDate(date)) return { error: "The date isn't a valid date." };
  if (date > todayIn(tz)) return { error: "The date can't be in the future." };
  const db = await getDb();
  await db.insert(pricePoints).values({
    orgId: homeId,
    itemId,
    cents: amount,
    vendorName: str(fd, "vendor", 120) || null,
    source: oneOf(fd, "source", PRICE_SOURCES, "rate_card"),
    pricedOn: date,
    note: str(fd, "note", 300) || null,
  });
  revalidatePath("/price-book", "layout");
  return { ok: "Price added" };
}

export async function removePoint(id: string, _prev: ActionState): Promise<ActionState> {
  const { homeId } = await owner();
  const db = await getDb();
  if (UUID.test(id)) await db.delete(pricePoints).where(and(eq(pricePoints.id, id), eq(pricePoints.orgId, homeId)));
  revalidatePath("/price-book", "layout");
  return { ok: "Removed" };
}

export async function setFee(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { homeId } = await owner();
  const n = Number(str(fd, "feePercent").replace("%", ""));
  if (!Number.isFinite(n) || n < 0 || n > 50) return { error: "Enter a percentage between 0 and 50." };
  const db = await getDb();
  await db.update(organizations).set({ feePercent: Math.round(n * 100) / 100 }).where(eq(organizations.id, homeId));
  revalidatePath("/price-book", "layout");
  return { ok: "Saved" };
}

// ---- bill lines ----

export type MatchInput = { itemId?: string; newItem?: { trade: string; name: string; unit: string }; cents: number };
export type MatchResult = { ok?: string; error?: string; item?: { id: string; trade: string; name: string; unit: PriceUnit } };

/** Adds one bill line's price to an item, making the item first when it is new. */
export async function matchLine(lineId: string, input: MatchInput): Promise<MatchResult> {
  const { homeId, tz } = await owner();
  if (!UUID.test(lineId)) return { error: "That line no longer exists." };
  const amount = Math.round(Number(input.cents));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 2_000_000_000) return { error: "Enter the price for one, like 185.00." };
  const db = await getDb();
  const [row] = await db
    .select({ line: invoiceLines, date: workOrders.invoiceDate, vendor: vendors.name })
    .from(invoiceLines)
    .innerJoin(workOrders, eq(workOrders.id, invoiceLines.workOrderId))
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .where(eq(invoiceLines.id, lineId));
  if (!row) return { error: "That line no longer exists." };
  const already = await db.select({ id: pricePoints.id }).from(pricePoints).where(eq(pricePoints.invoiceLineId, lineId)).limit(1);
  if (already.length) return { error: "That line is already in the price book." };

  let item = input.itemId ? await ownItem(homeId, input.itemId) : null;
  let made = false;
  if (!item && input.newItem) {
    const name = String(input.newItem.name ?? "").trim().slice(0, 120);
    const trade = String(input.newItem.trade ?? "").trim().slice(0, 60);
    if (!name || !trade) return { error: "Give the new item a name and a trade." };
    const unit = PRICE_UNITS.find((u) => u === input.newItem!.unit) ?? "job";
    const all = await db.select().from(priceItems).where(eq(priceItems.orgId, homeId));
    item = all.find((x) => x.name.trim().toLowerCase() === name.toLowerCase()) ?? null;
    if (!item) {
      [item] = await db.insert(priceItems).values({ orgId: homeId, trade, name, unit }).returning();
      made = true;
    }
  }
  if (!item) return { error: "Choose an item, or name a new one." };
  await db.insert(pricePoints).values({
    orgId: homeId,
    itemId: item.id,
    cents: amount,
    vendorName: row.vendor,
    source: "invoice",
    pricedOn: row.date ?? todayIn(tz),
    clientOrgId: row.line.orgId,
    workOrderId: row.line.workOrderId,
    invoiceLineId: row.line.id,
  });
  revalidatePath("/price-book", "layout");
  return { ok: made ? `Added to new item “${item.name}”` : `Added to “${item.name}”`, item: { id: item.id, trade: item.trade, name: item.name, unit: item.unit } };
}

/** Sets lines aside: tax, trip charges and parts are not prices worth keeping. */
export async function skipLines(lineIds: string[]): Promise<{ ok?: string; error?: string }> {
  await owner();
  const ids = lineIds.filter((id) => UUID.test(id)).slice(0, 200);
  if (!ids.length) return {};
  const db = await getDb();
  await db.update(invoiceLines).set({ priceSkipped: true }).where(inArray(invoiceLines.id, ids));
  revalidatePath("/price-book", "layout");
  return { ok: "Set aside" };
}

export async function suggestForOpenLines(): Promise<SuggestResult> {
  const { homeId } = await owner();
  if (await rateLimited("price-suggest", 30, 60 * 60 * 1000)) return { ok: false, reason: "That's a lot of suggestions in an hour. Try again later." };
  const db = await getDb();
  const { lines } = await openLines();
  const items = await db.select().from(priceItems).where(eq(priceItems.orgId, homeId));
  return suggestMatches(lines, items);
}
