import { and, eq, sql } from "drizzle-orm";
import { schema, type DB } from "@/db";
import {
  dailyScan,
  initial,
  opportunity,
  readFeed,
  scanKey,
  scanSources,
  type DailyScan,
  type Opportunity,
  type ScanSource,
} from "./owner-model";
import { parsePermits, permitsUrl } from "./owner-permits";
import { parseEcon, parseFour } from "./owner-portals";

const { ownerRecords: records, ownerBinding: b, users: u } = schema;
const zone = "America/Chicago";
const maxAttempts = 3;
const dailyLimit = 10;
const permitLimit = 5;

class SourceIssue extends Error {}

async function readSource(source: ScanSource, day: string): Promise<Opportunity[]> {
  // Only request fixed public endpoints. Never forward cookies, owner IDs or CRM contents.
  const url =
    source === "E-CON"
      ? "https://www.econgroup.us/bid-portal/"
      : source === "Four Pillars"
        ? "https://fourpillarsdev.com/subcontractors"
        : permitsUrl(source, day);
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
  body += decoder.decode();
  try {
    if (source === "E-CON") return parseEcon(body, day);
    if (source === "Four Pillars") return parseFour(body, day);
    return parsePermits(source, body, day);
  } catch {
    throw new SourceIssue("Unexpected format");
  }
}

function activeOwner(db: Pick<DB, "select">) {
  return db
    .select({ ownerId: b.ownerId, orgId: b.orgId })
    .from(b)
    .innerJoin(u, and(eq(u.id, b.ownerId), eq(u.orgId, b.orgId)))
    .where(and(eq(u.active, true), eq(u.role, "admin"), eq(u.siteAdmin, true)))
    .limit(1);
}

// The timer is separate from tenant jobs: results, failures and retries are owner-only.
export async function runDiscovery(db: DB, now = new Date(), read = readSource) {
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
  if (
    sameDay &&
    (!sameDay.failed.length || sameDay.attempt >= maxAttempts || now.getTime() - Date.parse(sameDay.at) < 3600000)
  )
    return;
  const sources = sameDay ? sameDay.failed : scanSources;
  const results = await Promise.allSettled(
    sources.map(async (source) => (await read(source, day)).map((raw) => opportunity.parse(raw))),
  );
  const report: DailyScan = {
    day,
    at: now.toISOString(),
    attempt: (sameDay?.attempt ?? 0) + 1,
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
    let permits = report.ids.filter((id) => id.startsWith("permit-")).length;
    for (const card of candidates) {
      if (report.ids.length >= dailyLimit) break;
      if (seen.has(card.id) || (card.kind === "Permit" && permits >= permitLimit)) continue;
      seen.add(card.id);
      const [inserted] = await tx
        .insert(records)
        .values({
          ...scope,
          key: "lead:" + card.id,
          content: { card, progress: initial },
          updatedAt: new Date(now.getTime() - report.ids.length),
        })
        .onConflictDoNothing()
        .returning({ key: records.key });
      if (inserted) {
        report.ids.push(card.id);
        if (card.kind === "Permit") permits++;
      }
    }
    await tx
      .insert(records)
      .values({ ...scope, key: scanKey, content: report, updatedAt: now })
      .onConflictDoUpdate({
        target: [records.orgId, records.ownerId, records.key],
        set: { content: report, updatedAt: now, revision: sql`${records.revision} + 1` },
      });
  });
}
