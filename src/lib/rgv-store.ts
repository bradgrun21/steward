import { and, eq, like, notLike, sql } from "drizzle-orm";
import { schema, type DB } from "@/db";
import type { Session } from "./auth";
import { todayIn } from "./dates";
import { activeOwner } from "./owner-discovery";
import { ownerScope } from "./owner-scope";
import { availability, availabilityKey, parseMarketBatch, readSlice, type MarketSlice } from "./rgv-market";

const { ownerBinding: binding, ownerRecords: records } = schema;
const keyFor = (slice: MarketSlice) => "market:" + slice.kind + ":" + slice.city;
const whereMarkets = (scope: { ownerId: string; orgId: string }) =>
  and(eq(records.orgId, scope.orgId), eq(records.ownerId, scope.ownerId), like(records.key, "market:%"),
    notLike(records.key, "market:rent:%"));

function validRows(rows: { key: string; content: unknown }[]) {
  const saved = new Map<string, MarketSlice>();
  for (const row of rows) {
    const slice = readSlice(row.content);
    if (slice && keyFor(slice) === row.key) saved.set(row.key, slice);
  }
  return saved;
}

// One record per geography and measurement method. A new batch may cover
// only a subset, and a redeploy can replay the same input.
export async function syncMarkets(db: DB, raw = process.env.STEWARD_RGV_MARKET) {
  if (!raw) return;
  const incoming = parseMarketBatch(raw, todayIn("America/Chicago"));
  return db.transaction(async tx => {
    const [scope] = await activeOwner(tx).for("update", { of: binding });
    if (!scope) return;
    const saved = validRows(await tx.select({ key: records.key, content: records.content })
      .from(records).where(whereMarkets(scope)));
    const updates = incoming.flatMap(content => {
      const key = keyFor(content);
      const old = saved.get(key);
      if (old && (old.end > content.end || (old.end === content.end && old.checked >= content.checked)
        || (old.points.length && !content.points.length))) return [];
      return [{ ...scope, key, content }];
    });
    if (updates.length) {
      await tx.insert(records).values(updates).onConflictDoUpdate({
        target: [records.orgId, records.ownerId, records.key],
        set: { content: sql`excluded.content`, revision: sql`${records.revision} + 1`, updatedAt: new Date() },
      });
    }
    return { received: incoming.length, imported: updates.length };
  });
}

export async function readMarkets(db: DB, session: Session | null): Promise<MarketSlice[]> {
  const scope = await ownerScope(session, db);
  if (!scope) throw new Error("No access");
  const rows = await db.select({ key: records.key, content: records.content })
    .from(records).where(whereMarkets(scope));
  return [...validRows(rows).values()];
}

export async function readCapacity(db: DB, session: Session | null) {
  const scope = await ownerScope(session, db);
  if (!scope) throw new Error("No access");
  const rows = await db.select({ key: records.key, content: records.content, revision: records.revision })
    .from(records).where(and(whereMarkets(scope), like(records.key, "market:capacity:%")));
  return rows.flatMap(row => {
    const s = availability.safeParse(row.content).data;
    return s && row.key === availabilityKey(s.city, s.index) ? [{...s, revision: row.revision}] : [];
  });
}
