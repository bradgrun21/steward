import { z } from "zod";
import catalog from "./rgv-catalog.json";

export const { counties, trades } = catalog;
export const markets = Object.values(counties).flat();
export const industries: Record<string, string> = catalog.industries;
export const countyOf = (city: string) =>
  Object.entries(counties).find(([, cities]) => cities.includes(city))?.[0] ?? "";
export const anchors = ["Rio Grande City", "McAllen", "Brownsville", "Port Isabel"];

// Each point contains the catalog index, average monthly searches, CPC in
// cents, advertiser competition index and 12 monthly estimates, oldest first.
// Missing keywords and months are never zero-filled.
const integer = z.number().int().min(0).max(100_000_000);
const point = z.tuple([integer.max(trades.length - 1), integer.min(1), integer.nullable(),
  integer.max(100).nullable()], integer.nullable()).refine(p => p.length === 16);
const slice = z.object({
  city: z.string().refine(c => markets.includes(c)),
  kind: z.enum(["direct", "named", "spanish"]),
  checked: z.iso.date(),
  end: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
  points: z.array(point).max(trades.length),
}).strict().refine(s => s.end <= s.checked.slice(0, 7)
  && new Set(s.points.map(p => p[0])).size === s.points.length);
export type MarketSlice = {
  city: string; kind: "direct" | "named" | "spanish"; checked: string; end: string; points: (number | null)[][];
};
export function readSlice(value: unknown): MarketSlice | undefined {
  return slice.safeParse(value).data;
}

export function parseMarketBatch(raw: string, today: string): MarketSlice[] {
  const data = z.object({ v: z.literal(1), slices: z.array(slice).min(1).max(markets.length * 3) })
    .strict().parse(JSON.parse(raw)).slices;
  if (data.some(s => s.checked > today) || !data.some(s => s.points.length)
      || new Set(data.map(s => s.kind + s.city)).size !== data.length) throw Error("Invalid RGV batch");
  return data;
}

export function marketTerm(index: number, city: string, kind: MarketSlice["kind"]) {
  const t = trades[index];
  if (kind === "direct") return t.en;
  return (kind === "spanish" ? t.es : t.en).replace(/ (near me|cerca de mi)$/, "")
    + " " + city.toLowerCase().replace("ñ", "n") + " tx";
}

// Compare adjacent three-month windows. A low base can make a single
// rounded bucket look like rapid growth, so omit trends for thin series.
export function signal(p: (number | null)[]) {
  const volume = p[1]!, cpc = p[2] === null ? null : p[2] / 100;
  const series = p.slice(4);
  const prev = series.slice(6, 9).reduce<number>((n, x) => n + (x ?? 0), 0);
  const now = series.slice(9).reduce<number>((n, x) => n + (x ?? 0), 0);
  const growth = prev >= 60 && series.slice(6).every(x => x !== null) ? Math.round(100 * (now / prev - 1)) : null;
  // Distinguish a rounded 10 with a single active month from recurring interest.
  const active = series.filter(x => x !== null && x > 0).length;
  const annual = series.reduce<number>((n,x) => n + (x ?? 0), 0);
  const demand = 58 * Math.min(1, Math.log10(1 + volume) / 3) + active;
  const price = 15 * Math.min(1, (cpc ?? 20) / 40);
  const momentum = 15 * Math.min(1, Math.max(0, ((growth ?? 0) + 50) / 100));
  return { volume, annual, cpc, growth, series, adIndex: p[3], score: Math.round(demand + price + momentum) };
}

export function buildMarkets(data: MarketSlice[], today: string) {
  const byCity = new Map<string, MarketSlice[]>();
  for (const s of data) {
    const group = byCity.get(s.city) ?? [];
    group.push(s);
    byCity.set(s.city, group);
  }
  function lookup(city: string) {
    return (byCity.get(city) ?? []).flatMap(s => s.points.map(p => ({
      ...signal(p), index: p[0]!, city, kind: s.kind, checked: s.checked, end: s.end,
      old: Date.parse(today) - Date.parse(s.end + "-01") > 125 * 86400000,
    })));
  }
  const observations = new Map(markets.map(city => [city, lookup(city)]));
  return markets.map(city => {
    const county = countyOf(city);
    const local = observations.get(city)!;
    // Only use observed positive series, preferring fresh in-city measurements.
    // Fallbacks are explicit comparisons and cannot outrank city evidence.
    const near = county === "Starr" ? "Rio Grande City" : county === "Hidalgo" ? "McAllen"
      : ["South Padre Island", "Laguna Vista", "Bayview", "Starbase"].includes(city) ? "Port Isabel" : "Brownsville";
    const reference = [near, ...anchors].find(c => c !== city && observations.get(c)?.some(m => m.kind === "direct" && !m.old));
    const rows = trades.map((trade, index) => {
      const evidence = local.filter(x => x.index === index).sort((a, b) =>
        Number(a.old) - Number(b.old) || Number(b.kind === "direct") - Number(a.kind === "direct")
        || b.volume - a.volume || a.kind.localeCompare(b.kind));
      const sample = evidence.find(m => !m.old);
      const comparison = reference ? observations.get(reference)?.find(m => m.index === index && m.kind === "direct" && !m.old) : undefined;
      return { ...trade, index, evidence, sample, comparison, shown: sample ?? comparison };
    }).sort((a, b) => Number(!!b.sample) - Number(!!a.sample) ||
      (b.shown?.score ?? -1) - (a.shown?.score ?? -1) || (b.shown?.volume ?? 0) - (a.shown?.volume ?? 0)
      || (b.shown?.annual ?? 0) - (a.shown?.annual ?? 0) || a.name.localeCompare(b.name));
    const slices = byCity.get(city) ?? [];
    return { city, county, rows, reference, measured: rows.filter(row => row.sample).length,
      scanned: slices.length > 0, direct: slices.some(s => s.kind === "direct"), checked: slices.map(s => s.checked).sort().at(-1) };
  });
}
export type CityMarket = ReturnType<typeof buildMarkets>[number];
export type MarketRow = CityMarket["rows"][number];

// A dated, owner-recorded sample of actual conversations. It is deliberately
// separate from the search score and cannot be overwritten by keyword imports.
export const availability = z.object({
  city: z.string().refine(c => markets.includes(c)),
  index: z.number().int().min(0).max(trades.length - 1),
  days: z.number().int().min(0).max(365),
  reached: z.number().int().min(1).max(500),
  available: z.number().int().min(0).max(500),
  checked: z.iso.date(),
}).strict().refine(s => s.available <= s.reached);
export type Availability = z.infer<typeof availability> & { revision: number };
export const availabilityKey = (city: string, index: number) => "market:capacity:" + city + ":" + index;
export function capacityLabel(s: Availability, today: string) {
  const time = s.days === 0 ? "same day" : "within " + s.days + (s.days === 1 ? " day" : " days");
  const old = Date.parse(today) - Date.parse(s.checked) > 30 * 86400000;
  return (old ? "Recheck · " : s.reached >= 3 && s.available === 0 ? "Possible gap · " : "")
    + s.available + " of " + s.reached + " available " + time;
}
