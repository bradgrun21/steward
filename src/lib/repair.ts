import type { Asset } from "@/db/schema";
import { health, type Entry } from "./unit-health";
import { daysBetween } from "./dates";

type Unit = Pick<Asset, "id" | "name" | "installDate" | "expectedLifeYears" | "replacementCost" | "healthReview">;
export function snapshot(a: Unit, rows: Entry[], today: string, exclude?: string) {
  const days = a.installDate ? daysBetween(a.installDate, today) : -1;
  const age = days < 0 ? null : days / 365.25;
  const h = health(
    exclude ? rows.filter((r) => r.order !== exclude) : rows,
    a.healthReview,
    today,
    age,
    a.expectedLifeYears,
    a.replacementCost,
  );
  const critical =
    a.healthReview.condition === "critical" &&
    h.factors.some((f) => f.name === "Physical condition" && f.loss !== null);
  const band =
    critical || h.range[1] < 60 ? "Review" : h.score === null ? "Incomplete" : h.score < 75 ? "Monitor" : "Maintain";
  const label = h.score !== null ? h.score + "/100" : h.available ? h.range.join("–") + " / 100" : "Needs data";
  const jobs = new Set(
    h.classified
      .filter(
        (r) =>
          (r.category === "repair" || r.category === "major") &&
          daysBetween(r.date, today) >= 0 &&
          daysBetween(r.date, today) < 365,
      )
      .map((r) => r.order),
  ).size;
  const current = rows
    .filter((r) => r.order === exclude)
    .map((r) => ({ ...r, category: a.healthReview.items?.[r.key]?.category }));
  return {
    id: a.id,
    name: a.name,
    age,
    life: a.expectedLifeYears,
    replacement: (a.replacementCost ?? 0) * 100,
    critical,
    band,
    label,
    upper: h.range[1],
    rating: h.rating,
    loss: h.factors[0].loss ? h.factors[0].name : null,
    prior: h.spending.repair,
    jobs,
    pending:
      h.unknown.length +
      h.classified.filter((r) => r.cents === null && (r.category === "repair" || r.category === "major")).length,
    current: current
      .filter((r) => !r.category || r.category === "repair" || r.category === "major")
      .map((r) => ({ label: r.description, cents: r.cents, confirmed: !!r.category })),
  };
}
export type Snapshot = ReturnType<typeof snapshot>;
export function compareRepair(u: Snapshot, cents: number) {
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  if (u.critical)
    return {
      percent: u.replacement > 0 ? Math.round((1000 * cents) / u.replacement) / 10 : null,
      title: "Inspect before deciding",
      reason: "Critical condition recorded. Check safety and serviceability first.",
    };
  if (!u.replacement || u.replacement <= 0)
    return {
      percent: null,
      title: "Add a replacement price",
      reason: "Use an equipment-only estimate to compare costs.",
    };
  const ratio = cents / u.replacement;
  const percent = Math.round(1000 * ratio) / 10;
  const concerns = [
    ...(u.age !== null && u.life && u.age >= u.life * 0.8 ? ["at least 80% of expected life used"] : []),
    ...(u.upper < 60 ? ["health below 60"] : []),
    ...(u.jobs >= 2 ? ["repeat breakdowns"] : []),
    ...(u.prior >= u.replacement * 0.5 ? ["past corrective costs at least 50% of replacement"] : []),
  ];
  if (ratio >= 0.5 || (ratio >= 0.25 && concerns.length))
    return {
      percent,
      title: "Get a replacement quote",
      reason:
        ratio >= 0.5
          ? "This repair alone reaches half the equipment price."
          : "Repair reaches 25% with " + concerns.join(", ") + ".",
    };
  if (ratio >= 0.25 || concerns.length || u.pending || u.rating === "Incomplete")
    return {
      percent,
      title: "Review the repair",
      reason: concerns.length
        ? "Check reliability · " + concerns.join(", ") + "."
        : ratio >= 0.25
          ? "Repair reaches 25% of the equipment price. Get a second estimate."
          : "Confirm missing history and condition before deciding.",
    };
  return {
    percent,
    title: "Repair looks reasonable",
    reason: "Under 25% with no recorded warning signs. Check warranty coverage first.",
  };
}
