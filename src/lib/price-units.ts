// Plain definitions for the price book, shared by the server and the screen.

export const PRICE_UNITS = ["unit", "visit", "sqft", "zone", "job", "hour"] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];
export const UNIT_LABEL: Record<PriceUnit, string> = {
  unit: "per unit",
  visit: "per visit",
  sqft: "per sq ft",
  zone: "per zone",
  job: "per job",
  hour: "per hour",
};

export const PRICE_SOURCES = ["invoice", "rate_card", "job_history"] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];
export const SOURCE_LABEL: Record<PriceSource, string> = {
  invoice: "Invoice",
  rate_card: "Vendor rate card",
  job_history: "Job history",
};

// Offered when naming an item's trade; any other text is accepted too.
export const EXTRA_TRADES = ["Pest control", "Janitorial", "Elevator", "Parking lot striping", "Irrigation", "Landscaping"];

export const RECENT_MONTHS = 24; // prices older than this don't shape the range
export const STALE_MONTHS = 12; // an item with no price newer than this is flagged

/** A vendor price with the coordination fee added, in cents. */
export function withFee(cents: number, feePercent: number): number {
  return Math.round(cents * (1 + feePercent / 100));
}

const STOP = new Set(["the", "and", "for", "per", "with", "of", "to", "a", "an", "on", "in", "at", "up", "all", "service", "services"]);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));

/** A rough word-overlap guess at which item a bill line is, for when AI suggestions aren't used. */
export function guessItem<T extends { id: string; name: string }>(text: string, items: T[]): T | null {
  const line = new Set(words(text));
  if (!line.size) return null;
  let best: T | null = null;
  let top = 0;
  for (const it of items) {
    const w = [...new Set(words(it.name))];
    if (!w.length) continue;
    const shared = w.filter((x) => line.has(x)).length;
    // most of the shorter wording must appear in the other, and one shared word only counts when that is all there is
    const smaller = Math.min(w.length, line.size);
    if (shared < Math.min(2, smaller)) continue;
    const score = shared / smaller;
    if (score > top) {
      top = score;
      best = it;
    }
  }
  return top >= 0.6 ? best : null;
}
