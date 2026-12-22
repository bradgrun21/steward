import type { Asset } from "@/db/schema";
import { daysBetween } from "./dates";
import { dollars } from "./money";

export const categories = {
  preventive: "Preventive",
  repair: "Corrective repair",
  major: "Major failure",
  upgrade: "Upgrade",
  other: "Other / cosmetic",
} as const;
export type Category = keyof typeof categories;
export const conditions = { excellent: 0, good: 2, fair: 5, poor: 8, critical: 10 };
export type Review = {
  condition?: keyof typeof conditions;
  inspected?: string;
  items?: Record<string, { category: Category; component?: string; installed?: string }>;
};
export type Entry = {
  key: string;
  order: string;
  number: number;
  description: string;
  date: string;
  cents: number | null;
  pm: boolean;
  due: string | null;
  completed: string | null;
};
export function health(
  rows: Entry[],
  review: Review,
  today: string,
  age: number | null,
  life: number | null,
  replacement: number | null,
) {
  const recent = (date: string) => daysBetween(date, today) >= 0 && daysBetween(date, today) < 365;
  const classified = rows.map((r) => ({ ...r, ...review.items?.[r.key] }));
  const spending = { preventive: 0, repair: 0, upgrade: 0, other: 0, unknown: 0 };
  const failures = new Map<string, number>();
  const maintenance = new Map<string, Entry>();
  const repairs = classified.filter((r) => r.category === "repair" || r.category === "major");
  for (const r of classified) {
    const cat = r.category === "major" ? "repair" : (r.category ?? "unknown");
    spending[cat] += r.cents ?? 0;
    if (cat === "repair" && recent(r.date))
      failures.set(r.order, Math.max(failures.get(r.order) ?? 0, r.category === "major" ? 10 : 5));
    if (r.pm && r.due && recent(r.due) && (r.completed || r.due < today)) maintenance.set(r.order, r);
  }
  const visits = Array.from(maintenance.values());
  const late = visits.filter((r) => !r.completed || r.completed > r.due!);
  const unknown = classified.filter((r) => !r.category);
  const knownRecent = classified.filter((r) => recent(r.date));
  const costKnown =
    rows.some((r) => r.cents !== null) &&
    !unknown.some((r) => r.cents !== null) &&
    !repairs.some((r) => r.cents === null);
  const ratio = age !== null && age >= 0 && life && life > 0 ? age / life : null;
  const condition = review.condition && review.inspected && recent(review.inspected) ? review.condition : null;
  function factor(name: string, max: number, loss: number | null, detail: string, records: Entry[] = []) {
    return { name, max, loss: loss === null ? null : Math.min(max, Math.max(0, Math.round(loss))), detail, records };
  }
  const factors = [
    factor(
      "Equipment age",
      30,
      ratio === null ? null : 30 * ratio * ratio,
      ratio === null
        ? "Add installation date and expected life."
        : age!.toFixed(1) + " of " + life + " years · 30 × fraction of life used squared.",
    ),
    factor(
      "Breakdowns",
      20,
      knownRecent.length && !knownRecent.some((r) => !r.category)
        ? [...failures.values()].reduce((s, v) => s + v, 0)
        : null,
      failures.size +
        " confirmed in 365 days · 5 per repair, 10 per major failure. Highest per job counts once. Requires reviewed recent history.",
      knownRecent,
    ),
    factor(
      "Corrective costs",
      25,
      costKnown && replacement && replacement > 0 ? (50 * spending.repair) / (replacement * 100) : null,
      dollars(spending.repair) +
        " confirmed lifetime repairs ÷ " +
        (replacement ? dollars(replacement * 100) : "missing replacement price") +
        " × 50. Requires priced repairs and reviewed charges.",
      classified.filter((r) => r.cents !== null || r.category === "repair" || r.category === "major"),
    ),
    factor(
      "Scheduled maintenance",
      15,
      visits.length ? (15 * late.length) / visits.length : null,
      late.length +
        " late or missed of " +
        visits.length +
        " due in 365 days · 15 × missed fraction. Uses scheduled jobs only.",
      visits,
    ),
    factor(
      "Physical condition",
      10,
      condition ? conditions[condition] : null,
      (review.condition ? review.condition + " · " + review.inspected + ". " : "") +
        "Assessment valid for 365 days. Excellent 0, good 2, fair 5, poor 8, critical 10.",
    ),
  ].sort((a, b) => (b.loss ?? -1) - (a.loss ?? -1));
  const available = factors.reduce((n, f) => n + (f.loss === null ? 0 : f.max), 0);
  const lost = factors.reduce((n, f) => n + (f.loss ?? 0), 0);
  const score = available === 100 ? 100 - lost : null;
  return {
    factors,
    classified,
    spending,
    unknown,
    available,
    lost,
    score,
    range: [available - lost, 100 - lost],
    rating:
      score === null
        ? "Incomplete"
        : score >= 90
          ? "Excellent"
          : score >= 75
            ? "Good"
            : score >= 60
              ? "Fair"
              : score >= 40
                ? "Poor"
                : "Critical",
  };
}

/** The directory and equipment map use the same health bands and score labels. */
export function healthSummary(
  unit: Pick<Asset, "installDate" | "expectedLifeYears" | "replacementCost" | "healthReview">,
  rows: Entry[],
  today: string,
) {
  const days = unit.installDate ? daysBetween(unit.installDate, today) : -1;
  const age = days < 0 ? null : days / 365.25;
  const h = health(rows, unit.healthReview, today, age, unit.expectedLifeYears, unit.replacementCost);
  const critical = unit.healthReview.condition === "critical" &&
    h.factors.some(f => f.name === "Physical condition" && f.loss !== null);
  const band = critical || h.range[1] < 60 ? "Review" : h.score === null ? "Incomplete" : h.score < 75 ? "Monitor" : "Maintain";
  return {
    age,
    critical,
    band,
    label: h.score !== null ? h.score + "/100" : h.available ? h.range.join("–") + " / 100" : "Needs data",
    upper: h.range[1],
    rating: h.rating,
    loss: h.factors[0].loss ? h.factors[0].name : null,
    repairCents: h.spending.repair,
    pending: h.unknown.length + h.classified.filter(r =>
      r.cents === null && (r.category === "repair" || r.category === "major")).length,
  };
}
