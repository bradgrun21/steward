import { isNull, and, eq, isNotNull } from "drizzle-orm";
import { planningBasis } from "./apply-equipment";
import { getDb, schema } from "@/db";
import { locationOptions } from "./queries";

const { assets, workOrders, invoiceLines } = schema;

export type CapitalRow = {
  id: string;
  name: string;
  code: string;
  category: string;
  location: string | null;
  inService: number | null; // year
  life: number | null;
  /** Price paid, then approved original estimate, then replacement cost */
  cost: number | null;
  costEstimated: boolean;
  replacement: number | null;
  age: number | null;
  perYear: number | null;
  bookValue: number | null;
  /** year it reaches the end of its expected life */
  due: number | null;
  overdue: boolean;
  /** dollars billed against this unit in the last three years, and ever */
  repairs3: number;
  repairsAll: number;
  /** repairs are a large share of replacement on a unit late in its life */
  flag: boolean;
};

export type CapitalPlan = {
  year: number;
  rows: CapitalRow[];
  /** units that can't be forecast until an install date and expected life are entered */
  incomplete: CapitalRow[];
  totals: { cost: number; bookValue: number; perYear: number; next5: number; next5Count: number; reserve: number; estimated: number };
  /** replacement cost falling due: index 0 is "already past expected life", then the next ten years */
  buckets: { label: string; year: number | null; total: number; units: string[] }[];
};

/** One year of straight-line depreciation for a unit, for its year-by-year table. */
export function schedule(cost: number, inService: number, life: number): { year: number; depreciation: number; total: number; bookValue: number }[] {
  const per = cost / life;
  return Array.from({ length: life }, (_, i) => ({
    year: inService + 1 + i,
    depreciation: per,
    total: per * (i + 1),
    bookValue: Math.max(0, cost - per * (i + 1)),
  }));
}

/**
 * The replacement forecast and book value of every piece of equipment in
 * service. Depreciation is straight-line: cost spread evenly over expected
 * life, starting the year after it went into service.
 */
export async function capitalPlan(orgId: string, today: string): Promise<CapitalPlan> {
  const db = await getDb();
  const year = Number(today.slice(0, 4));
  const [units, locs, billedJobs, single, shared] = await Promise.all([
    // extinguishers and shutoffs are kept with equipment but aren't capital items
    db.select().from(assets).where(and(eq(assets.orgId, orgId), eq(assets.status, "active"), isNull(assets.kind))),
    locationOptions(orgId),
    db
      .select({ id: workOrders.id, assetId: workOrders.assetId, amount: workOrders.invoiceAmount, cents: workOrders.invoiceCents, date: workOrders.invoiceDate, completedAt: workOrders.completedAt, createdAt: workOrders.createdAt })
      .from(workOrders)
      .where(and(eq(workOrders.orgId, orgId), isNotNull(workOrders.invoiceAmount))),
    db
      .select({ workOrderId: invoiceLines.workOrderId, assetId: invoiceLines.assetId, cents: invoiceLines.amountCents })
      .from(invoiceLines)
      .where(and(eq(invoiceLines.orgId, orgId), isNotNull(invoiceLines.assetId))),
    // lines that cover several units, as each unit's share
    db
      .select({ workOrderId: schema.invoiceLineAssets.workOrderId, assetId: schema.invoiceLineAssets.assetId, cents: schema.invoiceLineAssets.shareCents })
      .from(schema.invoiceLineAssets)
      .where(eq(schema.invoiceLineAssets.orgId, orgId)),
  ]);
  const lines: { workOrderId: string; assetId: string | null; cents: number | null }[] = [...single, ...shared];
  const label = new Map(locs.map((l) => [l.id, l.label]));

  // A bill split by unit counts line by line; a bill with no unit on its lines
  // counts in full against the work order's own unit.
  const linesByJob = new Map<string, typeof lines>();
  for (const l of lines) linesByJob.set(l.workOrderId, [...(linesByJob.get(l.workOrderId) ?? []), l]);
  const since = `${year - 3}${today.slice(4)}`;
  const spent = new Map<string, { recent: number; all: number }>();
  const add = (assetId: string, dollars: number, recent: boolean) => {
    const s = spent.get(assetId) ?? { recent: 0, all: 0 };
    s.all += dollars;
    if (recent) s.recent += dollars;
    spent.set(assetId, s);
  };
  for (const j of billedJobs) {
    const when = j.date ?? (j.completedAt ?? j.createdAt).toISOString().slice(0, 10);
    const recent = when >= since;
    const split = linesByJob.get(j.id);
    if (split) for (const l of split) add(l.assetId!, (l.cents ?? 0) / 100, recent);
    else if (j.assetId) add(j.assetId, j.cents !== null ? j.cents / 100 : j.amount!, recent);
  }

  const all = units.map((a): CapitalRow => {
    const inService = a.installDate ? Number(a.installDate.slice(0, 4)) : null;
    const life = a.expectedLifeYears && a.expectedLifeYears > 0 ? a.expectedLifeYears : null;
    const cost = planningBasis(a);
    const replacement = a.replacementCost ?? a.purchaseCost;
    const age = inService !== null ? Math.max(0, year - inService) : null;
    const perYear = cost !== null && life ? cost / life : null;
    const due = inService !== null && life ? inService + life : null;
    const s = spent.get(a.id) ?? { recent: 0, all: 0 };
    return {
      id: a.id,
      name: a.name,
      code: a.code,
      category: a.category,
      location: a.locationId ? (label.get(a.locationId) ?? null) : null,
      inService,
      life,
      cost,
      costEstimated: a.purchaseCost === null && cost !== null,
      replacement,
      age,
      perYear,
      bookValue: cost !== null && perYear !== null && age !== null ? Math.max(0, cost - perYear * age) : null,
      due,
      overdue: due !== null && due <= year,
      repairs3: s.recent,
      repairsAll: s.all,
      flag: !!replacement && !!life && age !== null && s.recent > replacement * 0.3 && age / life > 2 / 3,
    };
  });
  const rows = all.filter((r) => r.due !== null).sort((a, b) => a.due! - b.due! || a.name.localeCompare(b.name));
  const incomplete = all.filter((r) => r.due === null).sort((a, b) => a.name.localeCompare(b.name));

  const buckets: CapitalPlan["buckets"] = [
    { label: "Past due", year: null, total: 0, units: [] },
    ...Array.from({ length: 10 }, (_, i) => ({ label: String(year + 1 + i), year: year + 1 + i, total: 0, units: [] as string[] })),
  ];
  for (const r of rows) {
    const b = r.overdue ? buckets[0] : buckets.find((x) => x.year === r.due);
    if (!b) continue;
    b.total += r.replacement ?? 0;
    b.units.push(r.name);
  }
  const soon = rows.filter((r) => r.due! <= year + 5);
  const sum = (list: CapitalRow[], k: "cost" | "bookValue" | "perYear") => list.reduce((s, r) => s + (r[k] ?? 0), 0);
  return {
    year,
    rows,
    incomplete,
    buckets,
    totals: {
      cost: sum(all, "cost"),
      bookValue: sum(rows, "bookValue"),
      // a unit past its expected life is fully written down
      perYear: sum(rows.filter((r) => !r.overdue), "perYear"),
      next5: soon.reduce((s, r) => s + (r.replacement ?? 0), 0),
      next5Count: soon.length,
      reserve: buckets.reduce((s, b) => s + b.total, 0) / 10,
      estimated: all.filter((r) => r.costEstimated).length,
    },
  };
}
