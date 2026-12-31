import { and, asc, desc, eq, inArray, isNull, ne, notLike, sql } from "drizzle-orm";
import { schema, type DB } from "@/db";
import type { Session } from "./auth";
import { ownerScope } from "./owner-scope";
import { projectRank, rankSnapshot, type RankSnapshot } from "./owner-rank";
import { ACTIVE_STATUSES } from "./constants";
import {
  blank,
  initial,
  profile,
  readFeed,
  savedLead,
  decisionFor,
  lookup,
  opportunity,
  dailyScan,
  scanKey,
  type Lead,
  type Lookup,
  type DailyScan,
  type Opportunity,
} from "./owner-model";

const { organizations: orgs, users, ownerRecords: records, locations, workOrders: work, vendors, projects } = schema;

async function access(db: DB, session: Session | null) {
  const scope = await ownerScope(session, db);
  if (!scope) throw new Error("No access");
  return { scope, where: and(eq(records.ownerId, scope.ownerId), eq(records.orgId, scope.orgId)) };
}

// Only application-private records are read from the home org. Never place
// them on a client's row or in a client's own database export.
export async function ownerBook(db: DB, session: Session | null) {
  const { where } = await access(db, session);

  const rows = await db.select().from(records)
    .where(and(where, notLike(records.key, "ops:%"), notLike(records.key, "facilities:%"), notLike(records.key, "market:%")))
    .orderBy(desc(records.updatedAt));
  return assembleBook(rows);
}

// Pure projection shared by the owner page and private import verification.
export function assembleBook(rows: Pick<typeof records.$inferSelect, "content" | "key" | "revision">[]) {
  const feed = readFeed(process.env.STEWARD_OWNER_FEED);
  const cards = new Map<string, Lead>(feed.cards.map((o) => [o.id, { ...o, ...initial, revision: 0 }]));
  const profiles = new Map<string, { details: typeof blank; revision: number }>();
  const research = new Map<string, Lookup>();
  const ranks = new Map<string, RankSnapshot>();
  let problem = feed.problem;
  let discovery: DailyScan | null = null;
  for (const r of rows) {
    if (r.key === "rank-queue:daily" || r.key.startsWith("market:")) continue;
    if (r.key.startsWith("rank:")) {
      const parsed = rankSnapshot.safeParse(r.content);
      if (parsed.success && r.key === "rank:" + parsed.data.id) ranks.set(parsed.data.id, parsed.data);
      else problem = true;
    } else if (r.key === scanKey) {
      const result = dailyScan.safeParse(r.content);
      if (result.success) discovery = result.data;
      else problem = true;
    } else if (r.key.startsWith("contact:")) {
      const parsed = lookup.safeParse(r.content);
      if (parsed.success) research.set(r.key.slice(8), parsed.data);
      else problem = true;
    } else if (r.key.startsWith("client:")) {
      const p = profile.safeParse(r.content);
      if (p.success) profiles.set(r.key.slice(7), { details: p.data, revision: r.revision });
      else problem = true;
    } else {
      const p = savedLead.safeParse(r.content);
      if (!p.success || r.key !== "lead:" + p.data.card.id) {
        problem = true;
        continue;
      }
      const { card, progress } = p.data;
      const override = progress.researched;
      cards.set(card.id, {
        ...(cards.get(card.id) ?? card),
        ...progress,
        ...(override && {
          contact: override.contact,
          person: override.person,
          phone: override.phone,
          email: override.email,
          verifiedOn: override.verifiedOn,
        }),
        revision: r.revision,
      });
    }
  }
  const calls = readFeed(process.env.STEWARD_OWNER_CALLS);
  const matches = matchCalls([...cards.values()], calls.cards);
  for (const l of cards.values()) {
    const rank = projectRank(l, ranks.get(l.id));
    if (rank) l.rank = rank;
    const found = research.get(l.id);
    if (found?.name === l.name && found.cities.some(c => l.cities.includes(c))) l.lookup = found;
    const d = decisionFor(l);
    if (!d || l.researched || l.blocked || (l.person && d.person && l.person !== d.person)) continue;
    // Only fill gaps. Preserve designated procurement channels, manually edited
    // recipients, and the original card when saving progress or logging a call.
    if (l.kind === "Bid" || l.kind === "Subcontract" || l.kind === "Vendor intake") continue;
    const phone = l.phone || d.direct || d.office;
    const email = l.email || d.email || d.officeEmail;
    if (l.review && l.review.to !== (l.review.channel === "Email" ? email : phone)) continue;
    originals.set(l, opportunity.parse(l));
    l.phone = phone;
    l.email = email;
    if (d.person && !l.person) {
      l.person = d.person;
      l.contact = d.role;
    }
  }
  return { leads: [...cards.values()], profiles, problem: problem || calls.problem, discovery, ...matches };
}

// Server-side projection only. Never copy an automatic suggestion into a
// permanent lead on an unrelated progress edit.
const originals = new WeakMap<Lead, Opportunity>();
export function savedCard(lead: Lead) {
  return originals.get(lead) ?? opportunity.parse(lead);
}

// Never replace an existing record, an owner's contact corrections or a block.
// A shared phone is enough to suppress another call, but not to infer a match.
export function matchCalls(leads: Lead[], calls: Opportunity[]) {
  const phone = (value: string) => value.replace(/\D/g, "").slice(-10);
  const name = (value: string) => value.toLowerCase().replace(/\b(llc|inc)\b/g, "").replace(/[^a-z0-9]/g, "");
  const pending: Opportunity[] = [];
  const seen = [...leads];
  for (const call of calls) {
    const same = seen.find((l) => l.id === call.id) ?? seen.find((l) =>
      name(l.name) === name(call.name) && l.cities.some((c) => call.cities.includes(c)));
    if (same) {
      if (phone(same.phone) === phone(call.phone) && !same.blocked && !same.callBatch) {
        same.callBatch = call.callBatch;
        same.market ??= call.market;
      }
      continue;
    }
    if (!call.phone || seen.some((l) => phone(l.phone) === phone(call.phone))) continue;
    pending.push(call);
    seen.push({ ...call, ...initial, revision: 0 });
  }
  return { pending };
}

export async function saveRecord(db: DB, session: Session | null, key: string, revision: number, content: unknown) {
  const { scope, where } = await access(db, session);
  if (!Number.isSafeInteger(revision) || revision < 0) return false;
  const value = key.startsWith("client:") ? profile.parse(content) : savedLead.parse(content);
  if ("card" in value && key !== "lead:" + value.card.id) return false;
  const updated =
    revision === 0
      ? await db
          .insert(records)
          .values({ ...scope, key, content: value })
          .onConflictDoNothing()
          .returning({ key: records.key })
      : await db
          .update(records)
          .set({ revision: revision + 1, updatedAt: new Date(), content: value })
          .where(and(where, eq(records.key, key), eq(records.revision, revision)))
          .returning({ key: records.key });
  return updated.length === 1;
}

// Read-only projection. A site operator can already open each of these
// workspaces. Return only fields used here, never tokens or sign-in details.
export async function portfolio(db: DB, session: Session | null) {
  const { scope } = await access(db, session);
  const accounts = await db
    .select({ id: orgs.id, name: orgs.name, timezone: orgs.timezone, feePercent: orgs.feePercent })
    .from(orgs)
    .orderBy(asc(orgs.name));
  const ids = accounts.map((o) => o.id);
  const people = await db
    .select({ orgId: users.orgId, name: users.name, role: users.role, email: users.email, phone: users.phone })
    .from(users)
    .where(and(inArray(users.orgId, ids), eq(users.active, true)))
    .orderBy(asc(users.name));
  const sites = await db
    .select({ orgId: locations.orgId, name: locations.name })
    .from(locations)
    .where(and(inArray(locations.orgId, ids), isNull(locations.parentId)))
    .orderBy(asc(locations.name));
  const orders = await db
    .select({
      orgId: work.orgId,
      number: work.number,
      title: work.title,
      priority: work.priority,
      due: work.dueDate,
      approval: work.approvalStatus,
    })
    .from(work)
    .where(and(inArray(work.orgId, ids), inArray(work.status, ACTIVE_STATUSES)))
    .orderBy(asc(work.dueDate), desc(work.createdAt));
  const spending = await db
    .select({
      orgId: work.orgId,
      cents:
        sql<number>`coalesce(sum(coalesce(${work.invoiceCents}::bigint, ${work.invoiceAmount}::bigint * 100)),0)`.mapWith(
          Number,
        ),
    })
    .from(work)
    .where(and(inArray(work.orgId, ids), ne(work.status, "cancelled")))
    .groupBy(work.orgId);
  const suppliers = await db
    .select({
      orgId: vendors.orgId,
      name: vendors.name,
      phone: vendors.phone,
      email: vendors.email,
      trades: vendors.trades,
    })
    .from(vendors)
    .where(and(inArray(vendors.orgId, ids), eq(vendors.active, true)))
    .orderBy(asc(vendors.name));
  const plans = await db
    .select({ orgId: projects.orgId, name: projects.name, status: projects.status, target: projects.targetDate })
    .from(projects)
    .where(and(inArray(projects.orgId, ids), ne(projects.status, "done")))
    .orderBy(asc(projects.targetDate));
  return accounts.map((o) => {
    const belongs = (r: { orgId: string }) => r.orgId === o.id;
    return {
      ...o,
      home: o.id === scope.orgId,
      contacts: people.filter(belongs),
      sites: sites.filter(belongs).map((l) => l.name),
      orders: orders.filter(belongs),
      vendors: suppliers.filter(belongs),
      projects: plans.filter(belongs),
      cents: spending.find(belongs)?.cents ?? 0,
    };
  });
}
export type Account = Awaited<ReturnType<typeof portfolio>>[number] & { details: typeof blank; revision: number };

// An explicit owner import can add new prospects but can never alter notes,
// profiles, assignments, or progress already recorded for the same keys.
export async function importCards(db: DB, session: Session | null, raw: string) {
  const { scope } = await access(db, session);
  const feed = readFeed(raw);
  if (feed.problem || !feed.cards.length) return null;
  const existing = await ownerBook(db, session);
  const seen = new Set(existing.leads.map((l) => l.id));
  const added = feed.cards.filter((card) => !seen.has(card.id));
  if (!added.length) return 0;
  return db.transaction(async (tx) => (await insertNewCards(tx, scope, added, Date.now())).length);
}

// Batch the writes so even large scans and imports fit within Postgres
// parameter limits. Conflicts are always skipped, preserving the owner's work.
export async function insertNewCards(
  tx: Pick<DB, "insert">,
  scope: { ownerId: string; orgId: string },
  cards: Opportunity[],
  timestamp: number,
) {
  const ids: string[] = [];
  const batchSize = 200;
  for (let i = 0; i < cards.length; i += batchSize) {
    const rows = await tx
      .insert(records)
      .values(
        cards.slice(i, i + batchSize).map((card, rank) => ({
          ...scope,
          key: "lead:" + card.id,
          content: { card, progress: initial },
          updatedAt: new Date(timestamp - i - rank),
        })),
      )
      .onConflictDoNothing()
      .returning({ key: records.key });
    for (const row of rows) ids.push(row.key.slice("lead:".length));
  }
  return ids;
}
