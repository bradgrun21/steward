import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import { clean, keyOf, kinds, places, stages, trades, type Research } from "./rent-finder";

const services = new Set(trades.map(t => t.name));
const identity = {
  city: z.string().refine(c => places.includes(c)),
  service: z.string().refine(s => services.has(s)),
  checked: z.iso.date(),
};
export const reviewInput = z.object({ ...identity, stage: z.enum(stages),
  buyer: z.enum(["Unknown","Interested","Confirmed","Declined"]),
  note: z.string().trim().max(500),
}).strict();

const term = z.string().trim().min(1).max(180);
const keyword = z.object({ ...identity, kind: z.enum(kinds), term,
  volume: z.number().positive().max(100_000_000), cpc: z.number().min(0).max(1_000_000).nullable(),
  end: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/),
}).strict().refine(k => k.end < k.checked.slice(0,7));
const result = z.object({
  url: z.string().max(1024).refine(raw => {
    try {
      const u = new URL(raw);
      return u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash && !u.port
        && /^[\w.-]+\.[a-z]{2,}$/i.test(u.hostname) && !/[?#@\s\\]/.test(raw);
    } catch { return false; }
  }),
  title: z.string().trim().min(1).max(240), kind: z.enum(["local","other","directory"]),
}).strict();
const search = z.object({ ...identity, query: term, results: z.array(result).min(3).max(5) })
  .strict().refine(s => clean(s.query).replace(/,/g,"").endsWith(" " + clean(s.city) + " tx"))
  .refine(s => new Set(s.results.map(r => {
    try { return new URL(r.url).hostname.replace(/^www\./,""); } catch { return ""; }
  })).size === s.results.length);

export const research = z.object({ keywords: z.array(keyword).max(3000), searches: z.array(search).max(500) }).strict();
export function parseRentBatch(raw: string, today: string): Research {
  if (raw.length > 120000) throw Error("Oversize research");
  const body = raw.startsWith("gz:") ? gunzipSync(Buffer.from(raw.slice(3), "base64"),
    { maxOutputLength: 1_500_000 }).toString("utf8") : raw;
  const { keywords, searches } = research.extend({ v: z.literal(1) }).parse(JSON.parse(body));
  if (!(keywords.length + searches.length) ||
    [...keywords, ...searches].some(x => x.checked > today) ||
    new Set(keywords.map(k => keyOf(k.city,k.service) + ":" + k.kind)).size !== keywords.length ||
    new Set(searches.map(s => keyOf(s.city,s.service))).size !== searches.length) throw Error("Invalid research batch");
  return { keywords, searches };
}

// Allow a single snapshot or a set of exported keyword and search lists.
// All inputs pass through parseRentBatch together before any update.
export function bundleResearch(parts: string[]) {
  if (!parts.length || parts.some(s => !s)) throw Error("Empty file");
  if (parts.length === 1 && parts[0].startsWith("gz:")) return parts[0];
  const data: Research = {keywords: [], searches: []};
  for (const part of parts) {
    const rows: unknown = JSON.parse(part);
    if (parts.length === 1 && !Array.isArray(rows)) return part;
    if (!Array.isArray(rows) || !rows.length) throw Error("Expected research lists");
    for (const item of rows) {
      if (item && Array.isArray(item.results)) data.searches.push(item);
      else data.keywords.push(item);
    }
  }
  const bundle = research.parse(data);
  return "gz:" + gzipSync(JSON.stringify({v:1, ...bundle}),{level:9}).toString("base64");
}
