import assert from "node:assert/strict";
import test from "node:test";
import {
  analyze, area, clean, counties, countyPopulation, currentKeyword, domainFor, keyOf, kinds,
  mergeResearch, nextStep, places, rankOrder, rentEstimate, trades, weights,
  type Inputs, type Keyword, type Review, type Search,
} from "./rent-finder";

const today = "2026-12-31";
const base: Inputs = { today, keywords: [], searches: [], employers: {}, reviews: [], buyers: [] };
const service = "Crane rental";
const keyword = (city: string, changes: Partial<Keyword> = {}): Keyword => ({
  city, service, kind: "direct", term: "crane rental", volume: 500, cpc: null,
  checked: today, end: "2026-11", ...changes,
});
const search = (city: string, checked = today): Search => ({
  city, service, checked, query: "crane rental " + city,
  results: [
    { kind: "directory", url: "https://directory.example/", title: "Directory" },
    { kind: "local", url: "https://local.example/", title: "Local" },
    { kind: "other", url: "https://other.example/", title: "Other" },
  ],
});
const review = (city: string, buyer: Review["buyer"], checked = today): Review => ({
  city, service, buyer, checked, stage: "Shortlist", note: "", revision: 1,
});
const rowsOf = (input: Partial<Inputs>) =>
  new Map(analyze({ ...base, ...input }).filter(r => r.trade.name === service).map(r => [r.city, r]));

test("200 unique bilingual services in each of the 48 RGV markets", () => {
  assert.equal(trades.length, 200);
  assert.equal(places.length, 48);
  assert.equal(new Set(places).size, 48);
  assert.equal(area["Rio Grande City"], "Starr");
  assert.equal(area["Port Isabel"], "Cameron");
  assert.deepEqual(Object.keys(counties).sort(), Object.keys(countyPopulation).sort());
  const terms = new Set<string>();
  for (const trade of trades) {
    assert.ok(trade.match.length && trade.match.every(word => word.trim()));
    assert.match(trade.code, /^(?:\d{6})?$/);
    for (const rating of [trade.job, trade.intent, trade.repeat])
      assert.ok(Number.isInteger(rating) && rating >= 1 && rating <= 5);
    for (const term of [trade.en, trade.es]) {
      const phrase = clean(term).replace(/ (near me|cerca de mi)$/, "");
      assert.ok(phrase.trim());
      for (const city of places) terms.add(phrase + " " + clean(city) + " tx");
    }
  }
  assert.equal(terms.size, 19200);
  assert.equal(domainFor("Peñitas", service), "penitascranerental.com");
  const rows = analyze(base);
  assert.equal(rows.length, 9600);
  assert.equal(new Set(rows.map(r => r.key)).size, 9600);
  assert.equal(Object.values(weights).reduce((a, b) => a + b), 100);
  for (const r of rows) {
    assert.equal(r.key, keyOf(r.city, trades[r.index].name));
    assert.match(domainFor(r.city, r.trade.name), /^[a-z0-9]{1,63}\.com$/);
    assert.equal(r.evidence, 0);
    assert.equal(r.score, r.trade.job * 4 + r.trade.intent * 2 + r.trade.repeat);
    assert.equal(nextStep(r), "Check demand");
  }
});

test("direct measurements take priority, overlapping terms do not stack and CPC cannot inflate scores", () => {
  const samples = kinds.map((kind, i) => keyword(places[i], { kind }));
  const rows = rowsOf({ keywords: [
    ...samples, ...kinds.map(kind => keyword("McAllen", { kind, cpc: 900, volume: 1_000_000 })).reverse(),
    keyword("Mission", { end: "2026-01" }), keyword("Mission", { kind: "national" }),
  ] });
  assert.deepEqual(samples.map(k => rows.get(k.city)!.parts.Demand), [20, 16, 16, 14, 11]);
  const row = rows.get("McAllen")!;
  assert.equal(row.demand?.kind, "direct");
  assert.equal(row.observations.length, kinds.length);
  assert.equal(row.score, rows.get(places[0])!.score);
  assert.equal(rows.get("Mission")!.demand?.kind, "national");
  assert.equal(rows.get("Pharr")!.demand, undefined);
  assert.equal(nextStep(row), "Check results");
});

test("web samples and buyer commitments expire independently and stay in their original market", () => {
  const old = "2026-09-30", future = "2027-01-01";
  assert.equal(currentKeyword(keyword("Mission", { end: "2026-08" }), today), false);
  assert.equal(currentKeyword(keyword("Mission", { end: "2027-01" }), today), false);
  const rows = rowsOf({
    keywords: [keyword("McAllen"), keyword("Donna", { checked: future })],
    searches: [search("McAllen"), search("Mission", old), search("Donna", future), search("Brownsville"),
      { ...search("Pharr"), results: [] }, { ...search("Alamo"), results: search("Alamo").results.slice(0, 2) }],
    reviews: [review("McAllen", "Confirmed"), review("Mission", "Confirmed", old), review("Donna", "Interested", future)],
  });
  const mc = rows.get("McAllen")!;
  assert.equal(mc.evidence, 3);
  assert.equal(mc.local, 1);
  assert.equal(mc.parts["Organic opening"], 13);
  assert.equal(mc.parts["Rental partner"], 10);
  assert.equal(nextStep(mc), "Test a quote page");
  assert.equal(rows.get("Brownsville")!.evidence, 1);
  assert.equal(rows.get("Mission")!.sample?.checked, old);
  for (const city of ["Mission", "Donna", "Edinburg", "Pharr", "Alamo"]) {
    const r = rows.get(city)!;
    assert.equal(r.evidence, 0);
    assert.equal(r.confirmed, "Unknown");
    assert.equal(r.parts["Organic opening"], 0);
    assert.equal(r.parts["Rental partner"], 0);
    assert.equal(r.local, undefined);
    assert.ok(Number.isFinite(r.score));
  }
});

test("even extreme demand and a full sample of directories stay within the 100 point scale", () => {
  const city = "McAllen";
  const sample = search(city);
  const rows = analyze({
    ...base,
    keywords: trades.map(t => keyword(city, { service: t.name, volume: 100_000_000 })),
    searches: trades.map(t => ({ ...sample, service: t.name,
      results: sample.results.map(r => ({ ...r, kind: "directory" as const })) })),
    reviews: trades.map(t => ({ ...review(city, "Confirmed"), service: t.name })),
  });
  for (const row of rows) {
    assert.ok(Number.isInteger(row.score) && row.score >= 0 && row.score <= 100);
    for (const part of Object.keys(weights) as (keyof typeof weights)[])
      assert.ok(row.parts[part] >= 0 && row.parts[part] <= weights[part]);
    if (row.city === city) {
      assert.equal(row.parts["Organic opening"], 25);
      assert.equal(row.parts.Demand, 20);
    }
  }
});

test("a qualified trade match is a prospect, not a committed renter", () => {
  const cities = ["Pharr", "Mission", "McAllen"];
  const rows = rowsOf({
    buyers: [
      { id: "a", name: "Valley", service: "CRANE RENTAL with operator", cities },
      { id: "b", name: "Texas Crane Service", service: "Heavy equipment", cities: ["Mission"] },
      { id: "c", name: "Valley Paving", service: "Asphalt", cities },
    ],
    reviews: [review("McAllen", "Declined"), review("Mission", "Interested")],
  });
  assert.deepEqual(rows.get("Mission")!.buyers.map(r => r.id), ["a", "b"]);
  assert.deepEqual(["Pharr", "Mission", "McAllen", "San Benito"].map(c =>
    rows.get(c)!.parts["Rental partner"]), [2, 6, 0, 0]);
  assert.equal(rows.get("Pharr")!.confirmed, "Unknown");
});

test("supply requires two same-period peers in the same industry, normalized by county population", () => {
  const code = trades.find(t => t.name === service)!.code;
  const county = (n: number, period = "2026 Q1") => ({ period, url: "https://example.org", counts: { [code]: n } });
  const employers = { Hidalgo: county(30), Cameron: county(24), Starr: county(4), Willacy: county(1, "2025 Q4") };
  const rows = rowsOf({ employers });
  assert.equal(rows.get("Mission")!.parts["Provider supply"], 10);
  assert.equal(rows.get("Brownsville")!.parts["Provider supply"], 5);
  assert.equal(rows.get("Roma")!.parts["Provider supply"], 0);
  assert.equal(rows.get("Raymondville")!.hasSupply, false);
  const limited = rowsOf({ employers: { ...employers, Starr: county(0) } });
  assert.equal(limited.get("Mission")!.hasSupply, false);
  assert.equal(limited.get("Mission")!.parts["Provider supply"], 0);
});

test("sort on evidence before score, with a deterministic tie break", () => {
  const a = { score: 75, evidence: 1, key: "A" };
  assert.ok(rankOrder(a, { ...a, score: 100, evidence: 0 }) < 0);
  assert.ok(rankOrder(a, { ...a, score: 74 }) < 0);
  assert.ok(rankOrder(a, { ...a, key: "B" }) < 0);
});

test("refresh merges by city, service and keyword method, never rolls a series back", () => {
  const existing = { keywords: [keyword("Roma"), keyword("Pharr"), keyword("Roma", { kind: "named" })],
    searches: [search("Roma"), search("Pharr", "2026-10-01")] };
  const update = { keywords: [keyword("Roma", { end: "2026-10" }), keyword("Roma", { kind: "spanish" }),
    keyword("Pharr", { end: "2026-12" })], searches: [search("Roma", "2026-10-01"), search("Pharr")] };
  const result = mergeResearch(existing, update);
  assert.deepEqual(result.keywords, [keyword("Roma"), keyword("Pharr", { end: "2026-12" }),
    keyword("Roma", { kind: "named" }), keyword("Roma", { kind: "spanish" })]);
  assert.deepEqual(result.searches, [search("Roma"), search("Pharr")]);
  assert.deepEqual(mergeResearch(result, update), result);
});

test("rental scenarios use expected gross profit, show losses and floor the 3x target", () => {
  assert.deepEqual(rentEstimate(10, 20, 500, 500), { value: 1000, target: 333, net: 500 });
  assert.deepEqual(rentEstimate(0, 25, 1000, 500), { value: 0, target: 0, net: -500 });
});
