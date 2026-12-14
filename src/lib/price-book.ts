import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { PriceItem, PricePoint } from "@/db/schema";
import { addInterval } from "./dates";
import { aiConfigured } from "./nameplate";
import { PRICE_UNITS, RECENT_MONTHS, STALE_MONTHS } from "./price-units";

const { priceItems, pricePoints, invoiceLines, workOrders, organizations, vendors } = schema;

export type PriceStats = {
  count: number; // prices that shape the range
  total: number; // every price on file
  vendors: number;
  low: number | null;
  high: number | null;
  typical: number | null;
  ignored: number; // far-off prices left out of the range
  last: string | null;
  stale: boolean;
  old: boolean; // nothing recent at all: the range comes from older prices
};

const median = (sorted: number[]) => {
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : Math.round((sorted[m - 1] + sorted[m]) / 2);
};

/**
 * Works out an item's range from its prices. Only the last two years count,
 * and once there are five or more, a price more than double or less than half
 * the typical one is left out so one odd bill can't warp the range.
 */
export function priceStats(points: Pick<PricePoint, "cents" | "pricedOn" | "vendorName">[], today: string): PriceStats {
  const total = points.length;
  const last = points.reduce<string | null>((m, p) => (m === null || p.pricedOn > m ? p.pricedOn : m), null);
  const stale = last === null || last < addInterval(today, -STALE_MONTHS, "month");
  const cutoff = addInterval(today, -RECENT_MONTHS, "month");
  let used = points.filter((p) => p.pricedOn >= cutoff);
  const old = total > 0 && used.length === 0;
  if (old) used = points;
  let ignored = 0;
  if (used.length >= 5) {
    const mid = median(used.map((p) => p.cents).sort((a, b) => a - b));
    const kept = used.filter((p) => p.cents <= mid * 2 && p.cents >= mid / 2);
    ignored = used.length - kept.length;
    used = kept;
  }
  const sorted = used.map((p) => p.cents).sort((a, b) => a - b);
  return {
    count: used.length,
    total,
    vendors: new Set(used.map((p) => (p.vendorName ?? "").trim().toLowerCase()).filter(Boolean)).size,
    low: sorted.length ? sorted[0] : null,
    high: sorted.length ? sorted[sorted.length - 1] : null,
    typical: sorted.length ? median(sorted) : null,
    ignored,
    last,
    stale,
    old,
  };
}

export type PriceRow = { item: PriceItem; stats: PriceStats };

export async function priceBook(homeOrgId: string, today: string): Promise<PriceRow[]> {
  const db = await getDb();
  const items = await db.select().from(priceItems).where(eq(priceItems.orgId, homeOrgId)).orderBy(asc(priceItems.trade), asc(priceItems.name));
  const points = await db
    .select({ itemId: pricePoints.itemId, cents: pricePoints.cents, pricedOn: pricePoints.pricedOn, vendorName: pricePoints.vendorName })
    .from(pricePoints)
    .where(eq(pricePoints.orgId, homeOrgId));
  const by = new Map<string, typeof points>();
  for (const p of points) by.set(p.itemId, [...(by.get(p.itemId) ?? []), p]);
  return items.map((item) => ({ item, stats: priceStats(by.get(item.id) ?? [], today) }));
}

export type OpenLine = {
  id: string;
  description: string;
  detail: string | null;
  quantity: number | null;
  cents: number; // price for one, when the bill gives it; otherwise the line total
  client: string;
  vendor: string | null;
  trade: string | null;
  date: string | null;
  workOrderId: string;
  number: number;
};

/** Bill lines, across every client, that haven't been added to the price book or set aside. */
export async function openLines(limit = 60): Promise<{ lines: OpenLine[]; total: number }> {
  const db = await getDb();
  const where = and(eq(invoiceLines.priceSkipped, false), isNull(pricePoints.id), gt(invoiceLines.amountCents, 0));
  const rows = await db
    .select({
      line: invoiceLines,
      client: organizations.name,
      vendor: vendors.name,
      trade: workOrders.category,
      date: workOrders.invoiceDate,
      number: workOrders.number,
    })
    .from(invoiceLines)
    .innerJoin(workOrders, eq(workOrders.id, invoiceLines.workOrderId))
    .innerJoin(organizations, eq(organizations.id, invoiceLines.orgId))
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .leftJoin(pricePoints, eq(pricePoints.invoiceLineId, invoiceLines.id))
    .where(where)
    .orderBy(sql`${workOrders.invoiceDate} desc nulls last`, desc(workOrders.number), asc(invoiceLines.position))
    .limit(limit);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)` })
    .from(invoiceLines)
    .leftJoin(pricePoints, eq(pricePoints.invoiceLineId, invoiceLines.id))
    .where(where);
  return {
    total: Number(n),
    lines: rows.map(({ line, ...r }) => ({
      id: line.id,
      description: line.description,
      detail: line.detail,
      quantity: line.quantity,
      cents: line.unitCents && line.unitCents > 0 ? line.unitCents : (line.amountCents ?? 0),
      workOrderId: line.workOrderId,
      ...r,
    })),
  };
}

// ---- matching bill lines to items with AI ----

const Matches = z.object({
  matches: z.array(
    z.object({
      line: z.number().int().describe("The line's number from the list"),
      decision: z.enum(["existing", "new", "skip"]),
      item: z.number().int().nullable().describe("For 'existing': the item's number from the price book list"),
      newTrade: z.string().nullable().describe("For 'new': the trade, reusing a trade already in the price book when one fits"),
      newName: z.string().nullable().describe("For 'new': a short, reusable item name"),
      newUnit: z.enum(PRICE_UNITS).nullable().describe("For 'new': how the item is priced"),
    }),
  ),
});

export type Suggestion =
  | { lineId: string; decision: "existing"; itemId: string }
  | { lineId: string; decision: "new"; trade: string; name: string; unit: (typeof PRICE_UNITS)[number] }
  | { lineId: string; decision: "skip" };

export type SuggestResult = { ok: true; suggestions: Suggestion[] } | { ok: false; reason: string };

const INSTRUCTIONS = `A facilities management company keeps a price book: a list of standard jobs ("items") with what vendors have charged for each. Below are lines from vendor invoices, and the items already in the price book. For each invoice line, decide where its price belongs. The company's owner will review every suggestion before anything is saved.

- "existing": the line is the same job as an item already in the book, even if the vendor words it differently ("PM service RTU" and "AC unit check, rooftop" are the same job). Give that item's number. Only match when the scope and the pricing unit really are the same; a 20-ton unit and a 5-ton unit, or a quarterly visit and a one-off repair, are different items.
- "new": the line is a repeatable job worth tracking that the book doesn't have yet. Propose an item: a trade, a short name another person would recognise and that could apply to the next bill for the same job (no dates, unit numbers, or this building's names), and how it is priced.
- "skip": the line isn't a price worth keeping: sales tax, a discount, a credit, a generic trip or fuel charge, an individual part or material, or anything too vague to reuse.

Return one entry for every line, using the line numbers given.`;

export async function suggestMatches(lines: OpenLine[], items: PriceItem[]): Promise<SuggestResult> {
  if (!aiConfigured()) return { ok: false, reason: "Automatic suggestions aren't set up, so choose the items yourself." };
  if (!lines.length) return { ok: true, suggestions: [] };
  const client = new Anthropic({ timeout: 120_000, maxRetries: 1 });
  const list = (rows: string[]) => (rows.length ? rows.join("\n") : "(none yet)");
  const text = [
    INSTRUCTIONS,
    "\nPrice book items:",
    list(items.map((it, i) => `${i + 1}. [${it.trade}] ${it.name} (${it.unit})`)),
    "\nInvoice lines:",
    list(
      lines.map(
        (l, i) =>
          `${i + 1}. ${JSON.stringify(l.description)}${l.detail ? ` detail: ${JSON.stringify(l.detail)}` : ""} | vendor: ${l.vendor ?? "unknown"} | trade on the job: ${l.trade ?? "unknown"} | quantity: ${l.quantity ?? "not given"} | price: $${(l.cents / 100).toFixed(2)}`,
      ),
    ),
  ].join("\n");
  try {
    const response = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 8000,
      output_config: { effort: "low", format: zodOutputFormat(Matches) },
      messages: [{ role: "user", content: text }],
    });
    if (response.stop_reason === "refusal" || !response.parsed_output) return { ok: false, reason: "Suggestions couldn't be made just now. Choose the items yourself." };
    const suggestions: Suggestion[] = [];
    for (const m of response.parsed_output.matches) {
      const line = lines[m.line - 1];
      if (!line) continue;
      const item = m.item !== null ? items[m.item - 1] : undefined;
      if (m.decision === "existing" && item) suggestions.push({ lineId: line.id, decision: "existing", itemId: item.id });
      else if (m.decision === "new" && m.newName?.trim())
        suggestions.push({ lineId: line.id, decision: "new", trade: (m.newTrade ?? line.trade ?? "Other").trim().slice(0, 60), name: m.newName.trim().slice(0, 120), unit: m.newUnit ?? "job" });
      else if (m.decision === "skip") suggestions.push({ lineId: line.id, decision: "skip" });
    }
    return { ok: true, suggestions };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error("Price suggestions failed: the AI key was rejected");
      return { ok: false, reason: "Automatic suggestions are set up with a key that isn't working. Choose the items yourself for now." };
    }
    if (e instanceof Anthropic.RateLimitError) return { ok: false, reason: "Automatic suggestions are busy right now. Try again in a minute, or choose the items yourself." };
    if (e instanceof Anthropic.APIError) console.error("Price suggestions failed", e.status, e.message);
    else console.error("Price suggestions failed", e);
    return { ok: false, reason: "Suggestions couldn't be made just now. Choose the items yourself." };
  }
}
