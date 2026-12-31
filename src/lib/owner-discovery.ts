import { and, eq, sql } from "drizzle-orm";
import { schema, type DB } from "@/db";
import {
  dailyScan,
  opportunity,
  readFeed,
  scanKey,
  scanSources,
  type DailyScan,
  type Opportunity,
  type ScanSource,
} from "./owner-model";
import { readPermits } from "./owner-permits";
import { assembleBook, insertNewCards } from "./owner-store";
import { assess, callStatus } from "./owner-fit";
import { parseEcon, parseFour } from "./owner-portals";

const { ownerRecords: records, ownerBinding: b, users: u } = schema;
const zone = "America/Chicago";
const maxAttempts = 3;

class SourceIssue extends Error {}

// Only request fixed public endpoints. No cookies, owner IDs or CRM contents.
async function fetchText(url: string) {
  const res = await fetch(url, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(18000) });
  if (!res.ok || !res.body) throw new SourceIssue("HTTP " + res.status);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let body = "",
    bytes = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > 2_000_000) {
      await reader.cancel();
      throw new SourceIssue("Response too large");
    }
    body += decoder.decode(part.value, { stream: true });
  }
  return body + decoder.decode();
}

async function readSource(source: ScanSource, day: string): Promise<Opportunity[]> {
  try {
    if (source === "E-CON") return parseEcon(await fetchText("https://www.econgroup.us/bid-portal/"), day);
    if (source === "Four Pillars") return parseFour(await fetchText("https://fourpillarsdev.com/subcontractors"), day);
    return await readPermits(source, day, fetchText);
  } catch (error) {
    if (
      error instanceof SourceIssue ||
      error instanceof TypeError ||
      (error instanceof Error && error.name === "TimeoutError")
    )
      throw error;
    throw new SourceIssue("Unexpected format");
  }
}

export function activeOwner(db: Pick<DB, "select">) {
  return db
    .select({ ownerId: b.ownerId, orgId: b.orgId })
    .from(b)
    .innerJoin(u, and(eq(u.id, b.ownerId), eq(u.orgId, b.orgId)))
    .where(and(eq(u.active, true), eq(u.role, "admin"), eq(u.siteAdmin, true)))
    .limit(1);
}

// Server-only batch, never in Git or a tenant export. The active owner binding
// and the existing feed are checked inside the same transaction as the inserts.
export async function installOwnerCalls(db: DB, now = new Date()) {
  if (!process.env.STEWARD_OWNER_CALLS) return;
  const input = readFeed(process.env.STEWARD_OWNER_CALLS);
  if (input.problem || !input.cards.length || input.cards.some((l) => !l.phone || !l.market || !l.callBatch))
    throw new Error("Invalid private call list");
  return db.transaction(async (tx) => {
    const [owner] = await activeOwner(tx).for("update", { of: b });
    if (!owner) return;
    const load = async () => assembleBook(await tx.select({
      key: records.key, content: records.content, revision: records.revision,
    }).from(records).where(and(eq(records.orgId, owner.orgId), eq(records.ownerId, owner.ownerId),
      sql`${records.key} like 'lead:%'`)));
    const { pending } = await load();
    const added = await insertNewCards(tx, owner, pending, now.getTime());
    const { leads, problem } = await load();
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(now);
    const numbers = new Set(leads.filter(l => l.blocked && l.phone).map(l => l.phone.replace(/\D/g, "").slice(-10)));
    const ready = leads.filter(l => l.callBatch && !callStatus(l, day, numbers.has(l.phone.replace(/\D/g, "").slice(-10))));
    const scored = leads.filter(l => Number.isFinite(assess(l).bestScore)).length;
    return { added: added.length, ready: ready.length, scored, problem };
  });
}

// Only the private discovery worker consumes the staged list. The database
// conflict checks also protect restarts and overlapping scans.
let callsInstalled = false;

// The timer is separate from tenant jobs: results, failures and retries are owner-only.
export async function runDiscovery(db: DB, now = new Date(), read = readSource) {
  if (!callsInstalled && process.env.STEWARD_OWNER_CALLS) {
    try {
      const stats = await installOwnerCalls(db, now);
      if (stats) {
        callsInstalled = true;
        console.info("Private call list ready", JSON.stringify(stats));
      }
    } catch {
      console.error("Private call list could not be loaded.");
    }
  }
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
  if (clock < "06:30") return;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(now);
  const [scope] = await activeOwner(db);
  if (!scope) return;
  const mine = and(eq(records.orgId, scope.orgId), eq(records.ownerId, scope.ownerId));
  const marker = and(mine, eq(records.key, scanKey));
  const [row] = await db.select().from(records).where(marker).limit(1);
  const previous = dailyScan.safeParse(row?.content).data;
  if (previous && previous.day > day) return;
  const sameDay = previous?.day === day ? previous : null;
  // Recheck all sources once when upgrading from a limited scan, even on the same day.
  const retry = sameDay?.fullScan ? sameDay : null;
  if (retry && (!retry.failed.length || retry.attempt >= maxAttempts || now.getTime() - Date.parse(retry.at) < 3600000))
    return;
  const sources = retry ? retry.failed : scanSources;
  const results = await Promise.allSettled(
    sources.map(async (source) => (await read(source, day)).map((raw) => opportunity.parse(raw))),
  );
  const report: DailyScan = {
    day,
    at: now.toISOString(),
    fullScan: true,
    attempt: (retry?.attempt ?? 0) + 1,
    ids: [...(sameDay?.ids ?? [])],
    failed: [],
    issues: [],
  };
  const candidates: Opportunity[] = [];
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      report.failed.push(sources[i]);
      const issue =
        result.reason instanceof SourceIssue
          ? result.reason.message
          : result.reason?.name === "TimeoutError"
            ? "Timeout"
            : "Read failed";
      report.issues.push(sources[i] + " (" + issue + ")");
    } else candidates.push(...result.value);
  });
  // Do network I/O outside the transaction. Lock and recheck before writing
  // so overlapping instances cannot double-count results or replace edits.
  await db.transaction(async (tx) => {
    const [owner] = await activeOwner(tx).for("update", { of: b });
    if (owner?.ownerId !== scope.ownerId || owner.orgId !== scope.orgId) return;
    const [current] = await tx.select({ revision: records.revision }).from(records).where(marker).limit(1);
    if (current?.revision !== row?.revision) return;
    const seen = new Set(readFeed(process.env.STEWARD_OWNER_FEED).cards.map((c) => c.id));
    const unique = candidates.filter((card) => {
      if (seen.has(card.id)) return false;
      seen.add(card.id);
      return true;
    });
    const added = await insertNewCards(tx, scope, unique, now.getTime());
    report.ids = Array.from(new Set([...report.ids, ...added]));
    await tx
      .insert(records)
      .values({ ...scope, key: scanKey, content: report, updatedAt: now })
      .onConflictDoUpdate({
        target: [records.orgId, records.ownerId, records.key],
        set: { content: report, updatedAt: now, revision: sql`${records.revision} + 1` },
      });
  });
}
