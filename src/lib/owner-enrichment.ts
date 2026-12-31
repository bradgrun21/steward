import type { Session } from "./auth";
import { ownerScope } from "./owner-scope";
import { and, eq, or, like, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import { activeOwner } from "./owner-discovery";
import { decision, decisionFor, finalStage, leadCities, leadNumbers, type Lead, type Lookup } from "./owner-model";
import { decide } from "./owner-research";
import { searchBusiness } from "./owner-search";
import { assembleBook } from "./owner-store";

const { ownerRecords: records, ownerBinding: binding } = schema;
const clock = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" });
const day = (date: Date) => clock.format(date);
type Scope = { ownerId: string; orgId: string };
const mine = (s: Scope) => and(eq(records.ownerId, s.ownerId), eq(records.orgId, s.orgId));

async function load(tx: Pick<DB, "select">, scope: Scope) {
  const rows = await tx.select({ key: records.key, content: records.content, revision: records.revision })
    .from(records).where(and(mine(scope), or(like(records.key, "lead:%"), like(records.key, "contact:%"))));
  return assembleBook(rows);
}

const batch = z.array(z.object({
  id: z.string().regex(/^[a-z0-9-]{1,72}$/),
  name: z.string().min(1).max(140),
  cities: z.array(z.enum(leadCities)).min(1),
  result: decision,
})).min(1).max(500);

// A contact-only import requires the signed-in owner and matching business
// identity. Never create leads or change saved progress from a research file.
export async function installDecisions(db: DB, session: Session | null, data: unknown, now = new Date()) {
  const verified = await ownerScope(session, db);
  if (!verified) return;
  const parsed = batch.safeParse(data);
  if (!parsed.success) return;
  const entries = parsed.data;
  if (new Set(entries.map(row => row.id)).size !== entries.length) return;
  return db.transaction(async tx => {
    const [scope] = await activeOwner(tx).for("update", { of: binding });
    if (scope?.orgId !== verified.orgId || scope.ownerId !== verified.ownerId) return;
    const { leads, problem } = await load(tx, scope);
    if (problem) throw Error("Invalid private source");
    const index = new Map(leads.map(l => [l.id, l]));
    const values = entries.flatMap(({ id, name, cities, result }) => {
      const l = index.get(id);
      if (!l || l.blocked || l.name !== name || !l.cities.some(c => cities.includes(c))) return [];
      const content: Lookup = { name, cities: l.cities, result, attempt: 0, at: now.toISOString(), status: "Checked" };
      return [{ ...scope, key: "contact:" + id, content, updatedAt: now }];
    });
    // Reviewed data wins over an in-flight or failed automatic search. The
    // revision guard on completion prevents the worker from undoing this.
    const added = values.length ? await tx.insert(records).values(values).onConflictDoUpdate({
      target: [records.orgId, records.ownerId, records.key],
      set: { content: sql`excluded.content`, revision: sql`${records.revision} + 1`, updatedAt: now },
      setWhere: sql`(${records.content}->>'attempt')::integer > 0`,
    }).returning({ key: records.key }) : [];
    return { total: entries.length, matched: values.length, added: added.length };
  });
}

function eligible(l: Lead, now: Date) {
  if (l.blocked || finalStage(l.stage) || l.review) return false;
  // A dismissed lookup has no remaining evidence. Don't keep fetching it
  // again on every worker tick. The owner can still search manually.
  if (l.removedSources?.length && !decisionFor(l)) return false;
  const job = l.lookup;
  if (decisionFor(l)) {
    // A new storefront may have no listing yet. Recheck an empty automated
    // result once after two weeks, without replacing reviewed data.
    const d = job?.result;
    return l.kind === "Permit" && !l.decision && !l.researched && job?.attempt === 1 && !!d
      && !(d.person || d.office || d.officeEmail) && now.getTime() - Date.parse(job.at) >= 14 * 86400000;
  }
  if (!job) return true;
  if (job.status === "Unavailable") return false;
  const elapsed = now.getTime() - Date.parse(job.at);
  // Recover an interrupted process after its request timeout.
  if (job.status === "Searching") return elapsed >= 5 * 60_000;
  return elapsed >= job.attempt * 60 * 60_000;
}

export async function runContactResearch(db: DB, now = new Date(), search = searchBusiness) {
  if (search === searchBusiness && !process.env.ANTHROPIC_API_KEY) return;
  const claim = await db.transaction(async tx => {
    const [scope] = await activeOwner(tx).for("update", { of: binding });
    if (!scope) return;
    const { leads, problem } = await load(tx, scope);
    if (problem) return;
    const blocked = new Set(leads.filter(l => l.blocked).flatMap(leadNumbers));
    // Count retries conservatively. Excess leads stay queued for the next day.
    const spent = leads.reduce((n, l) => n + (l.lookup && day(new Date(l.lookup.at)) === day(now) ? l.lookup.attempt : 0), 0);
    if (spent >= 40) return;
    const lead = leads.filter(l => eligible(l, now) && !leadNumbers(l).some(n => blocked.has(n)))
      .sort((a, b) => a.checked.localeCompare(b.checked) || a.id.localeCompare(b.id))[0];
    if (!lead) return;
    const key = "contact:" + lead.id;
    const attempt = (lead.lookup?.attempt ?? 0) + 1;
    const content: Lookup = { name: lead.name, cities: lead.cities, at: now.toISOString(),
      attempt: Math.min(attempt, 3), status: attempt > 3 ? "Unavailable" : "Searching" };
    const [row] = await tx.insert(records).values({ ...scope, key, content, updatedAt: now }).onConflictDoUpdate({
      target: [records.orgId, records.ownerId, records.key],
      set: { content, updatedAt: now, revision: sql`${records.revision} + 1` },
    }).returning({ revision: records.revision });
    if (attempt <= 3) return { scope, key, lead, content, revision: row.revision };
  });
  if (!claim) return;
  const { scope, key, lead, revision } = claim;
  let content: Lookup;
  try {
    // Release the lock before any web request. This worker has no send path.
    const blocks = await search(lead);
    const result = decision.parse(decide(lead, blocks, day(now)));
    content = { ...claim.content, status: "Checked", result };
  } catch {
    content = { ...claim.content, status: claim.content.attempt >= 3 ? "Unavailable" : "Retrying" };
  }
  await db.transaction(async tx => {
    const [owner] = await activeOwner(tx).for("update", { of: binding });
    if (owner?.ownerId !== scope.ownerId || owner.orgId !== scope.orgId) return;
    const current = (await load(tx, scope)).leads.find(l => l.id === lead.id);
    if (!current || current.blocked || current.lookup?.status !== "Searching") return;
    await tx.update(records).set({ content, revision: revision + 1, updatedAt: new Date() })
      .where(and(mine(scope), eq(records.key, key), eq(records.revision, revision)));
  });
}
