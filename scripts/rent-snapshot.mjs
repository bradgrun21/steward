// node scripts/rent-snapshot.mjs YYYY-MM-DD < source.json
// Only include completed HYPD search-volume pages and public web samples.
// This is a partial update. The receiver merges by service, city and source.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const { counties, trades } = JSON.parse(readFileSync(new URL("../src/lib/rent-catalog.json", import.meta.url), "utf8"));
const cities = Object.values(counties).flat();
const services = new Set(trades.map(t => t.name));
const key = s => s.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
const age = (day, start) => (Date.parse(day) - Date.parse(start)) / 86400000;
const date = s => typeof s === "string" && /^20\d\d-\d\d-\d\d$/.test(s)
  && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const text = (s, n) => typeof s === "string" && s.length <= n && s.trim() && !/[\x00-\x1f\x7f]/.test(s);
const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000;
const record = obj => obj && typeof obj === "object" && !Array.isArray(obj);
const exact = (obj, fields) => record(obj) && Object.keys(obj).length === fields.length
  && fields.every(k => Object.hasOwn(obj, k));

const lookup = new Map();
function add(family, term, service, city) {
  const id = family + ":" + key(term);
  if (lookup.has(id)) throw Error("Ambiguous catalog terms");
  lookup.set(id, { service, city });
}
for (const trade of trades) {
  add("direct", trade.en, trade.name);
  for (const city of cities) {
    const suffix = " " + city + " tx";
    add("named", trade.en.replace(/ near me$/, "") + suffix, trade.name, city);
    add("spanish", trade.es.replace(/ cerca de m[ií]$/, "") + suffix, trade.name, city);
  }
}

function geography(s) {
  if (!record(s) || s.country !== "United States" || s.currency !== "USD"
    || !["English", "Spanish"].includes(s.language)) throw Error("Invalid country, currency or language");
  if (s.region == null && s.city == null && s.language === "English") return "national";
  if (s.region !== "Texas") throw Error("Invalid region");
  if (s.city == null) return s.language === "Spanish" ? "spanish" : "named";
  if (s.language !== "English" || !cities.includes(s.city)) throw Error("Invalid city or city language");
  return "direct";
}

function period(series, checked) {
  const months = record(series) ? Object.keys(series).sort() : [];
  if (months.length !== 12 || months.some((m, i) =>
    !/^20\d\d-(0[1-9]|1[0-2])$/.test(m) || (series[m] !== null && !count(series[m])) ||
    (i > 0 && age(m + "-01", months[i-1] + "-01") > 31))) throw Error("Invalid reporting window");
  const end = months.at(-1);
  if (end >= checked.slice(0, 7) || age(checked, end + "-01") > 125) throw Error("Stale or incomplete reporting period");
  return end;
}

function keywordRows(pages, checked) {
  const keywords = [];
  const seen = new Set();
  for (const page of pages) {
    const { searched, keywords: rows } = page?.result ?? page ?? {};
    const kind = geography(searched);
    if (!Array.isArray(rows) || !rows.length) throw Error("Incomplete keyword page");
    for (const r of rows) {
      if (!text(r?.keyword, 180)) throw Error("Missing keyword");
      const target = lookup.get((kind === "national" ? "named" : kind) + ":" + key(r.keyword));
      if (!target) throw Error("Keyword outside the catalog or incorrect geography");
      const city = target.city ?? searched.city;
      const service = target.service;
      const id = [city, service, kind].join(":");
      if (seen.has(id)) throw Error("Duplicate keyword");
      seen.add(id);
      if (r.search_volume !== null && !count(r.search_volume)) throw Error("Invalid search volume");
      if (r.cpc != null && (!Number.isFinite(r.cpc) || r.cpc < 0 || r.cpc > 1_000_000)) throw Error("Invalid CPC");
      // Omitted, suppressed and empty observations must never clear a measured row.
      if (!r.search_volume) continue;
      const end = period(r.monthly_searches, checked);
      keywords.push({ city, term: r.keyword.trim(), kind, volume: r.search_volume, cpc: r.cpc ?? null, end, checked, service });
    }
  }
  return keywords;
}

function webSamples(samples, checked) {
  const seen = new Set();
  return samples.map(s => {
    if (!exact(s, ["city", "service", "query", "checked", "results"]) ||
      !cities.includes(s.city) || !services.has(s.service) || !text(s.query, 180) ||
      !key(s.query).replace(/,/g, "").endsWith(" " + key(s.city) + " tx") ||
      !date(s.checked) || s.checked > checked || age(checked, s.checked) > 90 ||
      !Array.isArray(s.results) || s.results.length < 3 || s.results.length > 5)
      throw Error("Invalid web sample. Use a current query ending in the city and TX with 3–5 results");
    const id = s.city + ":" + s.service;
    if (seen.has(id)) throw Error("Duplicate web sample");
    seen.add(id);
    const hosts = new Set();
    for (const r of s.results) {
      if (!exact(r, ["url", "title", "kind"]) || !text(r.title, 240) || !text(r.url, 1024) ||
        !["local", "other", "directory"].includes(r.kind) || !/^https:\/\//.test(r.url) || /[?#@\s\\]/.test(r.url))
        throw Error("Invalid web result");
      let url;
      try { url = new URL(r.url); } catch { throw Error("Invalid result URL"); }
      const host = url.hostname.replace(/^www\./, "");
      if (url.port || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || hosts.has(host)) throw Error("Invalid or duplicate result host");
      hosts.add(host);
    }
    return s;
  });
}

export function prepare(source, checked) {
  if (!date(checked) || checked > today()) throw Error("Expected a valid check date through today (Chicago)");
  if (!record(source) || Object.keys(source).some(k => !["pages", "searches"].includes(k)))
    throw Error("Expected pages and/or searches");
  const { pages = [], searches = [] } = source;
  if (!Array.isArray(pages) || !Array.isArray(searches)) throw Error("Expected arrays of pages and searches");
  const data = { v: 1, keywords: keywordRows(pages, checked), searches: webSamples(searches, checked) };
  if (!data.keywords.length && !data.searches.length) throw Error("No usable observations");
  const body = JSON.stringify(data);
  if (data.keywords.length > 3000 || data.searches.length > 500 || Buffer.byteLength(body) > 1_500_000)
    throw Error("Split into smaller batches before delivery");
  const out = "gz:" + gzipSync(body, { level: 9 }).toString("base64");
  if (out.length > 120_000) throw Error("Split into smaller batches before delivery");
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    process.stdout.write(prepare(JSON.parse(readFileSync(0, "utf8")), process.argv[2]));
  } catch (error) {
    console.error(error instanceof SyntaxError ? "Invalid JSON" : error.message);
    process.exitCode = 1;
  }
}
