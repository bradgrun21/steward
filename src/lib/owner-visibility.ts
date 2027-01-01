import { z } from "zod";
import { leadGoogleLinks } from "./owner-google";
import { assess, facts } from "./owner-fit";
import { finalStage, leadCities, leadNumbers, type Lead } from "./owner-model";
import { rankKeyword, rankSnapshot, type RankSnapshot } from "./owner-rank";

export type VisibilityWindow = {
  days: number; count: number | null; kind: "new" | "minimum" | "net" | "pending"; asOf: string;
};
export type VisibilityRow = {
  id: string; name: string; city: string; service: string; keyword: string;
  contractor: boolean; eligible: boolean; web: string; score: number | null; reasons: string[];
  mapsUrl: string; searchUrl: string; profileUrl: string; rating: number | null; total: number | null;
  checked: string; maps: string; rankDate: string; change: number | null;
  windows: VisibilityWindow[];
  history: {date: string; maps: string; total: number | null; rating: number | null}[];
};

export function daysBetween(later: string, earlier: string) {
  // Date-only values denote Chicago calendar days, even across a DST change.
  return (Date.parse(later) - Date.parse(earlier)) / 86400000;
}
const periods = [30, 60, 90] as const;
const name = z.string().trim().min(1).max(140);
const city = z.enum(leadCities);
const placeId = z.string().regex(/^[a-zA-Z0-9_-]{15,160}$/);
const point = z.object({
  checked: z.iso.date(), total: z.number().int().min(0).max(10000000),
  rating: z.number().min(1).max(5).optional(),
  web: z.enum(["Website", "No site found", "Social only", "Unchecked"]),
  // Only the dates of the newest public reviews. No authors, text or account info.
  dates: z.array(z.iso.date()).max(500).optional(),
});
const identity = { name, city, keyword: rankKeyword.refine(Boolean), placeId };
const existing = point.extend({ ...identity, id: rankSnapshot.shape.id }).strict();
const discovery = point.extend({
  ...identity, phone: z.string().regex(/^\d{3}-\d{3}-\d{4}$/),
  maps: rankSnapshot.shape.maps, web: z.enum(["No site found", "Social only"]),
}).strict();
const observation = z.union([existing, discovery]).refine(p =>
  !p.dates || (p.dates.length <= p.total && p.dates.every((d, i, arr) => d <= p.checked && (!i || d <= arr[i - 1]))));
export type Observation = z.infer<typeof observation>;

export function parseVisibilityBatch(raw: string | undefined, day: string) {
  if (!raw) return [];
  const data = z.array(observation).min(1).max(250).parse(JSON.parse(raw));
  const targets = data.map(p => "id" in p ? p.id : p.placeId);
  if (new Set(targets).size !== data.length || new Set(data.map(p => p.placeId)).size !== data.length ||
      data.some(p => p.checked > day)) throw Error("Invalid visibility batch");
  return data;
}

// Store a compact summary per observation. A truncated newest-first sample
// proves only a minimum until it crosses the relevant window boundary.
export function summaryFor(p: Observation) {
  const ages = (p.dates || []).map(d => daysBetween(p.checked, d));
  const counts = periods.map(days => {
    if (!ages.length && p.total) return null;
    const count = ages.filter(age => age < days).length;
    return { count, complete: ages.length === p.total || count < ages.length };
  });
  return { checked: p.checked, total: p.total, rating: p.rating, web: p.web, counts };
}

const sample = point.omit({ dates: true }).extend({
  counts: z.array(z.object({ count: z.number().int().nonnegative(), complete: z.boolean() }).nullable()).length(3),
});
export const historySchema = z.object({
  name, city, placeId: placeId.optional(), samples: z.array(sample), ranks: z.array(rankSnapshot),
});
export type VisibilityHistory = z.output<typeof historySchema>;
export function knownPlace(lead: Lead) {
  return new URL(leadGoogleLinks(lead).maps).searchParams.get("query_place_id") || undefined;
}
export function sameBusiness(lead: Lead, h?: VisibilityHistory) {
  if (!h || h.name !== lead.name || h.city !== lead.cities[0]) return;
  if (h.placeId) {
    const known = knownPlace(lead);
    if ((known && h.placeId !== known) || lead.removedSources?.some(url =>
      new URL(url).searchParams.get("query_place_id") === h.placeId)) return;
  }
  return h;
}
export function profileLink(business: string, place: string) {
  return "https://www.google.com/maps/search/?" + new URLSearchParams({ api: "1", query: business, query_place_id: place });
}

function recent(history: VisibilityHistory | undefined): VisibilityWindow[] {
  const samples = history?.samples ?? [];
  const latest = samples[0];
  return periods.map((days, i): VisibilityWindow => {
    const asOf = latest?.checked || "";
    const actual = latest?.counts[i];
    if (actual) return { days, count: actual.count, kind: actual.complete ? "new" : "minimum", asOf };
    const baseline = samples.find(s => daysBetween(asOf, s.checked) === days);
    if (baseline) return { days, count: latest.total - baseline.total, kind: "net", asOf };
    return { days, count: null, kind: "pending", asOf };
  });
}

function scoreOf(position: number | null, total: number | null, rating: number | null, windows: VisibilityWindow[]) {
  const rank = position === null ? 0 : Math.max(0, 35 - 3 * (position - 1));
  const volume = total === null ? 0 : Math.round(25 * Math.min(1, Math.sqrt(total / 200)));
  const stars = rating === null ? 0 : Math.max(0, Math.round(10 * (rating - 3.5)));
  // Distinct months. Count only dated evidence, never net change or the same review twice.
  const weights = [15, 6, 4];
  let activity = 0;
  let counted = 0;
  windows.forEach(({ kind, count }, i) => {
    if (count === null || (kind !== "new" && kind !== "minimum")) return;
    activity += Math.round(weights[i] * Math.min(1, Math.max(0, count - counted) / 5));
    counted = count;
  });
  const reasons = [
    "Maps " + rank + "/35 · 35 for first, then 3 fewer per position",
    "Review total " + volume + "/25 · square-root scale up to 200 reviews",
    "Rating " + stars + "/15 · 3.5 to 5 stars",
    "New reviews " + activity + "/25 · up to 15, 6 and 4 points for five reviews in each successive 30-day period",
  ];
  const score = total === null && rating === null && position === null ? null : rank + volume + stars + activity;
  return { score, reasons };
}
function mapLabel(value: RankSnapshot["maps"]) {
  if (typeof value === "string") return value === "unavailable" ? "Unavailable" : "Unverified";
  return value[0] === null ? "Outside top " + value[1] : "#" + value[0];
}
const gap = (web: string) => ["No site found", "Social only", "Confirmed no site"].includes(web);

export function visibilityRow(lead: Lead, raw: VisibilityHistory | undefined, today: string): VisibilityRow {
  const h = sameBusiness(lead, raw);
  const last = h?.samples[0];
  const f = facts(lead);
  const keyword = lead.rankKeyword || lead.rank?.keyword || h?.ranks[0]?.keyword || "";
  const ranks = (h?.ranks || []).filter(r => r.keyword === keyword && r.id === lead.id);
  const rank = ranks[0];
  const position = rank && Array.isArray(rank.maps) ? rank.maps[0] : lead.rank?.maps.position ?? null;
  const prev = ranks[1]?.maps;
  const change = position !== null && Array.isArray(prev) && prev[0] !== null ? prev[0] - position : null;
  const windows = recent(h);
  const total = last ? last.total : f.reviews ?? null;
  const rating = last ? last.rating ?? null : f.rating ?? null;
  const checked = last?.checked || (total !== null || rating !== null ? lead.checked : "");
  const rankDate = rank?.checked || lead.rank?.maps.checked || "";
  const maps = rank ? mapLabel(rank.maps) : position ? "#" + position : "Pending";
  // Positive site evidence wins over a stale missing-site check. Unknown domains
  // and unrelated directory links are never proof of a website gap.
  const known = [lead.findings?.web, lead.market?.web, last?.web].find(w => w && ["Website", "Needs work", "Broken website", "Booking only"].includes(w));
  const web = lead.rank?.domain || lead.rankDomain ? "Website" : known ||
    (lead.findings?.web === "Confirmed no site" ? lead.findings.web : last?.web || f.web);
  const contractor = assess(lead).clientTypes.includes("Vendor back office");
  const stale = (date: string) => !!date && daysBetween(today, date) > 60;
  const { score, reasons } = scoreOf(stale(rankDate) ? null : position, stale(checked) ? null : total,
    stale(checked) ? null : rating, stale(checked) ? [] : windows);
  if (stale(checked) || stale(rankDate)) reasons.push("Observations over 60 days old are excluded from the score.");
  const eligible = gap(web) && !stale(last?.checked || lead.checked) && !lead.rejectedNumbers?.length &&
    (!lead.removedSources?.length || !!h?.placeId) && score !== null &&
    !lead.review && !["Permit", "Project", "Bid", "Subcontract", "Vendor intake"].includes(lead.kind);
  const days = new Map<string, VisibilityRow["history"][number]>();
  for (const p of h?.samples ?? []) days.set(p.checked, { date: p.checked, total: p.total, rating: p.rating ?? null, maps: "" });
  for (const r of ranks) days.set(r.checked, { date: r.checked, total: null, rating: null, ...days.get(r.checked), maps: mapLabel(r.maps) });
  const location = h?.placeId || knownPlace(lead);
  const profileUrl = location ? profileLink(lead.name, location) : "";
  const search = encodeURIComponent([lead.name, lead.cities[0], "TX"].join(" "));
  return {
    id: lead.id, name: lead.name, city: lead.cities[0], service: lead.service, keyword, contractor,
    eligible, web, score, reasons, rating, total, checked, maps, rankDate, change, windows,
    history: [...days.values()].sort((a,b) => b.date.localeCompare(a.date)), profileUrl,
    mapsUrl: lead.rank?.mapsUrl || "https://www.google.com/maps/search/" + search,
    searchUrl: "https://www.google.com/search?q=" + search,
  };
}

export function activeLeads(leads: Lead[]) {
  const blocked = new Set(leads.filter(l => l.blocked).flatMap(leadNumbers));
  return leads.filter(l => !l.removed && !l.blocked && !finalStage(l.stage) && !leadNumbers(l).some(n => blocked.has(n)));
}

export function visibilityRows(leads: Lead[], histories: Map<string, VisibilityHistory>, today: string) {
  const seen = new Set<string>();
  const active = activeLeads(leads);
  const byId = new Map(active.map(l => [l.id, l]));
  return active.map(l => visibilityRow(l, histories.get(l.id), today))
    .sort((a,b) => (b.score ?? -1) - (a.score ?? -1) || (b.total ?? 0) - (a.total ?? 0) ||
      a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .filter(row => {
      if (!row.eligible) return true;
      const numbers = leadNumbers(byId.get(row.id)!);
      const key = histories.get(row.id)?.placeId;
      const ids = [...numbers, ...(key ? [key] : []), row.name.toLowerCase() + ":" + row.city];
      if (ids.some(id => seen.has(id))) return false;
      ids.forEach(id => seen.add(id));
      return true;
    });
}
