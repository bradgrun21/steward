import catalog from "./rent-catalog.json";
import population from "./rent-population.json";
import type { EmployerData } from "./rgv-employers";

export const { counties, trades } = catalog;
export const places = Object.values(counties).flat();
export const area = Object.fromEntries(Object.entries(counties).flatMap(([name, cities]) =>
  cities.map(city => [city, name])));
export const census: Record<string, { people: number; url: string }> = population;
export const stages = ["Explore", "Shortlist", "Testing", "Rented", "Pass"] as const;
export type Review = {
  city: string; service: string; stage: typeof stages[number]; buyer: "Unknown" | "Interested" | "Confirmed" | "Declined";
  note: string; checked: string; revision: number;
};
export const kinds = ["direct", "named", "spanish", "national", "basket"] as const;
export type Keyword = { city: string; service: string; kind: typeof kinds[number]; term: string;
  volume: number; cpc: number | null; checked: string; end: string };
export type Search = { city: string; service: string; checked: string; query: string;
  results: { url: string; title: string; kind: "local" | "directory" | "other" }[] };
export type Buyer = { id: string; name: string; service: string; cities: string[] };
export type Research = { keywords: Keyword[]; searches: Search[] };
export type Inputs = Research & { today: string; buyers: Buyer[]; reviews: Review[]; employers: EmployerData };
export const keyOf = (city: string, service: string) => city + ":" + service;
export const clean = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const domainFor = (city: string, service: string) => clean(city + service)
  .replace(/[^a-z0-9]/g, "").slice(0,63) + ".com";
const age = (day: string, date: string) => (Date.parse(day) - Date.parse(date)) / 86400000;
export const currentKeyword = (item: Keyword, day: string) =>
  item.checked <= day && item.end <= day.slice(0,7) && age(day, item.end + "-01") <= 125;
export const evidenceNames = {
  direct: "In-city term", named: "City named · TX", spanish: "Spanish · TX", national: "City named · US", basket: "Related terms · city",
};

export function mergeResearch(existing: Research, update: Research): Research {
  const keywords = new Map<string, Keyword>();
  const searches = new Map<string, Search>();
  for (const k of [...existing.keywords, ...update.keywords]) {
    const id = keyOf(k.city, k.service) + ":" + k.kind;
    const prior = keywords.get(id);
    if (!prior || k.end > prior.end || (k.end === prior.end && k.checked > prior.checked)) keywords.set(id, k);
  }
  for (const item of [...existing.searches, ...update.searches]) {
    const id = keyOf(item.city, item.service);
    if ((searches.get(id)?.checked ?? "") < item.checked) searches.set(id, item);
  }
  return { keywords: [...keywords.values()], searches: [...searches.values()] };
}

export function rentEstimate(leads: number, percent: number, profit: number, fee: number) {
  const value = Math.round(leads * percent / 100 * profit);
  return { value, target: Math.floor(value / 3), net: value - fee };
}

export const weights = { Demand: 20, "Organic opening": 25, "Provider supply": 10,
  "Job potential": 20, "Buyer intent": 10, Recurrence: 5, "Rental partner": 10 };

export function analyze(input: Inputs) {
  const { today } = input;
  const keywords = new Map<string, Keyword[]>();
  for (const item of input.keywords) {
    const key = keyOf(item.city, item.service);
    const list = keywords.get(key) ?? [];
    list.push(item);
    keywords.set(key, list);
  }
  const searches = new Map(input.searches.map(s => [keyOf(s.city,s.service),s]));
  const notes = new Map(input.reviews.map(r => [keyOf(r.city,r.service),r]));
  const match = new Map<string, Buyer[]>();
  const people = input.buyers.map(b => ({ b, text: clean(b.service + " " + b.name) }));
  for (const trade of trades) {
    for (const { b, text } of people) {
      if (!trade.match.some(word => word && text.includes(clean(word)))) continue;
      for (const city of b.cities) {
        const key = keyOf(city,trade.name);
        const list = match.get(key) ?? [];
        list.push(b);
        match.set(key,list);
      }
    }
  }
  return places.flatMap(city => trades.map((trade,index) => {
    const key = keyOf(city, trade.name);
    const county = area[city];
    const observations = (keywords.get(key) ?? []).sort((a,b) =>
      kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
    // Never stack overlapping search volumes or infer missing observations from another city.
    const demand = observations.find(o => currentKeyword(o,today));
    const sample = searches.get(key);
    const fresh = sample && sample.results.length >= 3 && sample.checked <= today && age(today,sample.checked) <= 90 ? sample : undefined;
    const local = fresh?.results.filter(r => r.kind === "local").length;
    const buyers = match.get(key) ?? [];
    const review = notes.get(key);
    const confirmed = review && review.checked <= today && age(today,review.checked) <= 90 ? review.buyer : "Unknown";
    const worksites = input.employers[county]?.counts[trade.code];
    // Broad county industry proxy. Compare density only against other RGV
    // counties reporting the same industry and quarter, not absolute totals.
    const density = (c: string) => {
      const n = input.employers[c]?.counts[trade.code];
      const pop = countyPopulation[c];
      if (!n || !pop || input.employers[c].period !== input.employers[county]?.period) return;
      return n / pop;
    };
    const here = density(county);
    const peers = Object.keys(counties).filter(c => c !== county).map(density)
      .filter((v): v is number => v != null);
    const hasSupply = !!here && peers.length >= 2;
    const factor = demand ? { direct: 1, named: .8, spanish: .8, national: .7, basket: .55 }[demand.kind] : 0;
    const organic = fresh?.results.reduce((n,r) => n + (r.kind === "directory" ? 1 : r.kind === "other" ? .5 : 0), 0);
    const parts = {
      Demand: demand ? Math.round(20 * Math.min(1, Math.log10(1 + demand.volume) / 2.4) * factor) : 0,
      "Organic opening": fresh ? Math.round(25 * (organic ?? 0) / fresh.results.length) : 0,
      "Provider supply": hasSupply ? Math.round(10 * peers.filter(v => v > here).length / peers.length) : 0,
      "Job potential": trade.job * 4, "Buyer intent": trade.intent * 2, Recurrence: trade.repeat,
      "Rental partner": confirmed === "Confirmed" ? 10 : confirmed === "Interested" ? 6 :
        confirmed === "Declined" || !buyers.length ? 0 : 2,
    };
    const score = Object.values(parts).reduce((sum,n) => sum+n,0);
    const evidence = demand && fresh ? 3 : demand ? 2 : fresh ? 1 : 0;
    return { key, city, county, trade, index, demand, observations, sample, fresh, local, worksites, hasSupply,
      buyers, review, parts, score, evidence, confirmed };
  })).sort(rankOrder);
}
export type Opportunity = ReturnType<typeof analyze>[number];
export function rankOrder(a: {score:number; evidence:number; key:string}, b: typeof a) {
  return b.evidence - a.evidence || b.score - a.score || a.key.localeCompare(b.key);
}

// 2020 Census resident population. City boundaries alone would omit unincorporated areas.
export const countyPopulation: Record<string,number> = {
  Hidalgo: 870781, Cameron: 421017, Starr: 65920, Willacy: 20164,
};
export const coverage = ["Needs research", "Web sample only", "Search demand only", "Demand + web"];
export function nextStep(row: Opportunity) {
  if (row.review?.stage === "Rented") return "Review renewal";
  if (row.review?.stage === "Pass") return "On hold";
  if (!row.demand) return "Check demand";
  if (!row.fresh) return "Check results";
  if (row.confirmed === "Confirmed") return "Test a quote page";
  if (row.confirmed === "Declined" || !row.buyers.length) return "Find a partner";
  return row.confirmed === "Interested" ? "Confirm pricing" : "Validate a buyer";
}
