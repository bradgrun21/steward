import { and, eq, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import { activeOwner } from "./owner-discovery";
import { finalStage } from "./owner-model";
import { daysBetween, parseVisibilityBatch, type Observation } from "./owner-visibility";
import { discoverContractors, readHistory, visibilityUpdates } from "./owner-visibility-store";
import { mapCenters, matchesRank, rankSnapshot, type RankSnapshot } from "./owner-rank";
import { assembleBook } from "./owner-store";

const { ownerRecords: records, ownerBinding: binding } = schema;
const batch = z.array(rankSnapshot).min(1).max(500);
const clock = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });
const queue = "rank-queue:daily";

// This is a private, replaceable delivery envelope, not the source of
// historical results. Once installed each snapshot lives in owner_records.
export function parseRankBatch(raw: string | undefined, now: Date) {
  if (!raw) return [];
  const entries = batch.parse(JSON.parse(raw));
  if (new Set(entries.map(s => s.id)).size !== entries.length || entries.some(s => s.checked > clock.format(now)))
    throw Error("Invalid rank batch");
  return entries;
}

export async function syncOwnerRanks(db: DB, now = new Date(), raw = process.env.STEWARD_OWNER_RANKS,
  visibilityRaw = process.env.STEWARD_OWNER_VISIBILITY) {
  let incoming: RankSnapshot[] = [];
  let invalid = false;
  try {
    incoming = parseRankBatch(raw, now);
  } catch {
    // Even a malformed deployment must not disable subsequent checks.
    invalid = true;
  }
  const today = clock.format(now);
  let profiles: Observation[] = [];
  let invalidVisibility = false;
  try {
    profiles = parseVisibilityBatch(visibilityRaw, today);
  } catch {
    invalidVisibility = true;
  }
  return db.transaction(async tx => {
    const [scope] = await activeOwner(tx).for("update", { of: binding });
    if (!scope) return;
    const rows = await tx.select({ key: records.key, content: records.content, revision: records.revision })
      .from(records).where(and(eq(records.orgId, scope.orgId), eq(records.ownerId, scope.ownerId),
        or(like(records.key, "lead:%"), like(records.key, "rank:%"), like(records.key, "visibility:%"), eq(records.key, queue))));
    const { leads, removed, problem } = assembleBook(rows);
    if (problem) throw Error("Invalid owner data");
    const histories = readHistory(rows);
    const discovery = await discoverContractors(tx, scope, leads, removed, profiles, histories, now);
    const active = leads.filter(l => !l.blocked && !finalStage(l.stage));
    const byId = new Map(active.map(l => [l.id, l]));
    const saved = new Map<string, RankSnapshot>();
    for (const r of rows) {
      if (r.key.startsWith("rank:")) {
        const s = rankSnapshot.parse(r.content);
        saved.set(s.id, s);
      }
    }
    const previous = new Map(saved);
    const updates: { key: string; content: unknown }[] = [];
    let matched = 0;
    for (const s of [...incoming.filter(s => !discovery.ranks.some(r => r.id === s.id)), ...discovery.ranks]) {
      const l = byId.get(s.id);
      if (!l || l.blocked || !matchesRank(l, s)) continue;
      matched++;
      const old = saved.get(l.id);
      if (old && matchesRank(l, old) && old.checked >= s.checked) continue;
      updates.push({ key: "rank:" + l.id, content: s });
      saved.set(l.id, s);
    }

    // Include feed-only, scanned, manually added and imported leads. Leave out
    // contacts, communications, scores, addresses and all private free text.
    const pending = active.flatMap(l => {
      const snapshot = saved.get(l.id);
      const current = snapshot && matchesRank(l, snapshot) ? snapshot : undefined;
      if (current && daysBetween(today, current.checked) < (current.domain ? 30 : 7)) return [];
      return [{
        id: l.id, name: l.name, city: l.cities[0], center: mapCenters[l.cities[0]],
        keyword: l.rankKeyword || "", suggestion: current?.keyword || l.rank?.keyword || "",
        checked: current?.checked || "", domain: l.rankDomain || "", kind: l.kind, segment: l.segment || "",
      }];
    }).sort((a,b) => a.checked.localeCompare(b.checked) || a.id.localeCompare(b.id));
    const added = updates.length;
    const tracking = visibilityUpdates(leads, histories, discovery.sightings, previous, saved, today);
    updates.push(...tracking, { key: queue, content: pending });
    await tx.insert(records).values(updates.map(row => ({ ...scope, ...row, updatedAt: now })))
      .onConflictDoUpdate({
        target: [records.orgId, records.ownerId, records.key],
        set: { content: sql`excluded.content`, revision: sql`${records.revision} + 1`, updatedAt: now },
        setWhere: sql`${records.content} IS DISTINCT FROM excluded.content`,
      });
    return { invalid, invalidVisibility, discovered: discovery.ranks.length, histories: tracking.length - 2, imported: added, matched, total: leads.length, pending: pending.length };
  });
}
