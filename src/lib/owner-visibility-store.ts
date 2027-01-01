import { createHash } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { type Session } from "./auth";
import { ownerScope } from "./owner-scope";
import { ownerBook, insertNewCards, savedCard } from "./owner-store";
import { opportunity, initial, numberKey, leadNumbers, type Lead } from "./owner-model";
import { mapCenters, matchesRank, projectRank, rankSnapshot, type RankSnapshot } from "./owner-rank";
import {
  activeLeads, daysBetween, historySchema, knownPlace, profileLink, sameBusiness, summaryFor, visibilityRow,
  visibilityRows, type Observation, type VisibilityHistory,
} from "./owner-visibility";

const records = schema.ownerRecords;
const queue = "visibility:queue";
const prefix = "visibility:history:";
type Row = { key: string; content: unknown };
type Scope = { orgId: string; ownerId: string };

export function readHistory(rows: Row[]) {
  const all = new Map<string, VisibilityHistory>();
  for (const row of rows) {
    if (row.key.startsWith(prefix)) all.set(row.key.slice(prefix.length), historySchema.parse(row.content));
  }
  return all;
}

export async function readVisibility(db: DB, session: Session | null, today: string) {
  const scope = await ownerScope(session, db);
  if (!scope) throw Error("No access");
  const [{ leads }, stored] = await Promise.all([
    ownerBook(db, session),
    db.select({key: records.key, content: records.content}).from(records)
      .where(and(eq(records.orgId, scope.orgId), eq(records.ownerId, scope.ownerId), like(records.key, "visibility:%"))),
  ]);
  const pending = stored.find(s => s.key === queue)?.content;
  return { rows: visibilityRows(leads, readHistory(stored), today), pending: Array.isArray(pending) ? pending.length : 0 };
}

const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

// Only the owner's private importer creates prospects. A missing domain alone
// never qualifies a discovery. Never reattach a removed or corrected contact.
export async function discoverContractors(
  tx: Pick<DB, "insert">, scope: Scope, leads: Lead[], removed: Lead[], observations: Observation[],
  histories: Map<string, VisibilityHistory>, now: Date,
) {
  const existing = [...leads, ...removed];
  const phones = new Set(existing.flatMap(l => [...leadNumbers(l), ...(l.rejectedNumbers ?? []), numberKey(savedCard(l).phone)]));
  const names = new Set(existing.flatMap(l => [normalized(l.name), normalized(savedCard(l).name)]));
  const places = new Set([...histories.values()].map(h => h.placeId));
  existing.forEach(l => places.add(knownPlace(l)));
  const cards = [];
  const sightings = new Map<string, Observation>();
  const ranks = new Map<string, RankSnapshot>();
  for (const o of observations) {
    if ("id" in o) {
      sightings.set(o.id, o);
      continue;
    }
    const phone = numberKey(o.phone);
    if (names.has(normalized(o.name)) || phones.has(phone) || places.has(o.placeId)) continue;
    const id = "maps-" + createHash("sha256").update(o.placeId).digest("hex").slice(0, 28);
    const href = profileLink(o.name, o.placeId);
    const card = opportunity.parse({
      id, name: o.name, cities: [o.city], kind: "Prospect", service: o.keyword,
      checked: o.checked, phone: o.phone, sources: [{ label: "Google Maps listing", href }],
      market: { site: "Unknown", trade: "Trade", web: o.web, reviews: o.total, rating: o.rating },
      reason: "RGV contractor discovery. No independent website found in the public profile and web check.",
      step: "Confirm the business, service area and preferred quote link before offering a website.",
    });
    phones.add(phone);
    names.add(normalized(o.name));
    places.add(o.placeId);
    cards.push(card);
    sightings.set(id, o);
    ranks.set(id, rankSnapshot.parse({
      id, name: o.name, city: o.city, checked: o.checked, keyword: o.keyword,
      maps: o.maps, organic: "unverified", local: "unverified",
    }));
  }
  const added = new Set(await insertNewCards(tx, scope, cards, now.getTime()));
  for (const card of cards) {
    if (added.has(card.id)) leads.push({ ...card, ...initial, revision: 1 });
    else { sightings.delete(card.id); ranks.delete(card.id); }
  }
  return { sightings, ranks: [...ranks.values()] };
}

// Histories live under their own keys. Never advance a sales record's revision,
// copy private notes to the research queue or mix two businesses after an edit.
export function visibilityUpdates(
  leads: Lead[], histories: Map<string, VisibilityHistory>, sightings: Map<string, Observation>,
  previous: Map<string, RankSnapshot>, saved: Map<string, RankSnapshot>, today: string,
) {
  const updates: Row[] = [];
  const places = new Map([...histories].map(([id,h]) => [h.placeId, id]));
  const pending = [];
  for (const l of activeLeads(leads)) {
    const city = l.cities[0];
    const last = sameBusiness(l, histories.get(l.id));
    const h: VisibilityHistory = {
      name: l.name, city, placeId: last?.placeId, samples: [...(last?.samples || [])], ranks: [...(last?.ranks || [])],
    };
    let changed = false;
    for (const r of [previous.get(l.id), saved.get(l.id)]) {
      if (!r || !matchesRank(l, r) || h.ranks.some(v => v.checked === r.checked && v.keyword === r.keyword)) continue;
      h.ranks.unshift(r);
      changed = true;
    }
    const o = sightings.get(l.id);
    const assigned = o && places.get(o.placeId);
    const pinned = h.placeId || knownPlace(l);
    const dismissed = o && l.removedSources?.some(url => new URL(url).searchParams.get("query_place_id") === o.placeId);
    if (o && o.name === l.name && o.city === city && (!assigned || assigned === l.id) &&
        (!pinned || pinned === o.placeId) && !dismissed &&
        (!l.rankKeyword || l.rankKeyword === o.keyword) && (!h.samples.length || o.checked > h.samples[0].checked)) {
      h.placeId = o.placeId;
      places.set(o.placeId, l.id);
      h.samples.unshift(summaryFor(o));
      changed = true;
    }
    if (changed) {
      h.ranks = h.ranks.slice(0, 180);
      h.samples = h.samples.slice(0, 180);
      updates.push({ key: prefix + l.id, content: h });
    }
    const checked = h.samples[0]?.checked;
    const row = visibilityRow({ ...l, rank: projectRank(l, saved.get(l.id)) }, h, today);
    if (checked && daysBetween(today, checked) < (row.eligible ? 7 : 30)) continue;
    pending.push({ id: l.id, name: l.name, city, center: mapCenters[city], keyword: row.keyword,
      placeId: pinned, contractor: row.contractor, web: row.web, checked: checked || "" });
  }
  pending.sort((a,b) => a.checked.localeCompare(b.checked) || Number(b.contractor) - Number(a.contractor) || a.id.localeCompare(b.id));
  updates.push({ key: queue, content: pending });
  updates.push({ key: "visibility:scan", content: discoverySearches(today) });
  return updates;
}

// The connected research worker reads these non-personal search assignments.
// Across one cycle every supported city is paired with every trade.
const trades = ["electrician", "AC repair", "plumber", "roofing contractor", "locksmith",
  "appliance repair", "fence contractor", "garage door repair", "painters", "pressure washing",
  "tree service", "junk removal", "landscaping", "pest control", "sprinkler repair",
  "concrete contractor", "handyman", "commercial cleaning", "flooring contractor", "remodeling contractor"];

export function discoverySearches(today: string) {
  const cities = Object.entries(mapCenters);
  const start = daysBetween(today, "2026-12-31") * 4;
  return Array.from({ length: 4 }, (_, i) => {
    const index = start + i;
    const position = ((index % cities.length) + cities.length) % cities.length;
    const [city, center] = cities[position];
    const offset = position + Math.floor(index / cities.length);
    const keyword = trades[((offset % trades.length) + trades.length) % trades.length];
    return { city, center, keyword, day: today };
  });
}
