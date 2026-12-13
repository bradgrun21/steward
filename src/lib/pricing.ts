import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { WorkOrder } from "@/db/schema";

const { workOrders, vendors, assets } = schema;

// Finds past jobs like this one so a manager can see what similar work cost
// before approving. Matching is by equipment, trade and shared words. It is
// deliberately simple and explainable; an AI matcher can replace `score()`
// later without changing anything that calls this file.

const STOP = new Set(
  "the a an and or of to in on at for with from is are was not no its it this that has have had been be by near out up off into over under after before very just our your their there here when what will can could should would also some any all one two".split(
    " ",
  ),
);

export function keywords(text: string): Set<string> {
  const out = new Set<string>();
  for (let w of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length < 3 || STOP.has(w)) continue;
    // crude stemming so "leaking", "leaks" and "leak" match
    w = w.replace(/(ing|ed|es|s)$/, "");
    if (w.length >= 3) out.add(w);
  }
  return out;
}

export type PastJob = {
  id: string;
  number: number;
  title: string;
  amount: number;
  completedAt: Date | null;
  vendor: string | null;
  asset: string | null;
  reasons: string[];
  score: number;
};

export type PriceHistory = {
  jobs: PastJob[];
  low: number;
  high: number;
  typical: number; // median
} | null;

export async function priceHistory(wo: WorkOrder, limit = 5): Promise<PriceHistory> {
  const db = await getDb();
  const rows = await db
    .select({ wo: workOrders, vendor: vendors.name, asset: assets.name })
    .from(workOrders)
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .leftJoin(assets, eq(assets.id, workOrders.assetId))
    .where(and(eq(workOrders.orgId, wo.orgId), isNotNull(workOrders.invoiceAmount), ne(workOrders.id, wo.id)))
    .orderBy(desc(workOrders.createdAt))
    .limit(500);

  const mine = keywords(`${wo.title} ${wo.description ?? ""}`);
  const scored: PastJob[] = [];
  for (const r of rows) {
    const reasons: string[] = [];
    let score = 0;
    if (wo.assetId && r.wo.assetId === wo.assetId) {
      score += 4;
      reasons.push("Same equipment");
    }
    if (wo.category && r.wo.category === wo.category) {
      score += 2;
      reasons.push("Same trade");
    }
    const theirs = keywords(`${r.wo.title} ${r.wo.description ?? ""} ${r.wo.vendorNotes ?? ""}`);
    let shared = 0;
    for (const k of mine) if (theirs.has(k)) shared++;
    if (shared > 0) {
      score += Math.min(shared, 4) * 1.5;
      reasons.push("Similar wording");
    }
    // A shared trade alone is too weak to call "similar" unless nothing better exists.
    if (score < 2) continue;
    scored.push({
      id: r.wo.id,
      number: r.wo.number,
      title: r.wo.title,
      amount: r.wo.invoiceAmount!,
      completedAt: r.wo.completedAt,
      vendor: r.vendor,
      asset: r.asset,
      reasons,
      score,
    });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score || (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0));
  const jobs = scored.slice(0, limit);
  const amounts = jobs.map((j) => j.amount).sort((a, b) => a - b);
  const mid = Math.floor(amounts.length / 2);
  return {
    jobs,
    low: amounts[0],
    high: amounts[amounts.length - 1],
    typical: amounts.length % 2 ? amounts[mid] : Math.round((amounts[mid - 1] + amounts[mid]) / 2),
  };
}
