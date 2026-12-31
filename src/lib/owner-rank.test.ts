import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { schema } from "@/db";
import { assess } from "./owner-fit";
import { initial, opportunity, tracking, type Lead } from "./owner-model";
import { rankSnapshot, projectRank, rankDomain } from "./owner-rank";
import { parseRankBatch, syncOwnerRanks } from "./owner-rank-job";
import { ownerBook, savedCard, importCards, saveRecord } from "./owner-store";

const day = "2026-12-31";
const now = new Date(day + "T18:00:00Z");
const card = opportunity.parse({ id: "example-1", name: "Example Electric", kind: "Prospect",
  cities: ["McAllen", "Mission"], service: "Electrical contractor", reason: "Example only",
  checked: day, phone: "956-555-0101", portal: "https://example.org/about" });
const lead: Lead = { ...card, ...initial, revision: 1 };
const snapshot = rankSnapshot.parse({
  id: card.id, name: card.name, keyword: "electrician", city: "McAllen", domain: "example.org",
  checked: day, maps: [2, 12], local: [null, 3], organic: [4, 10],
});
const staged = JSON.stringify([snapshot]);
test("rankings distinguish all three result types and do not send contact details to Google", () => {
  const rank = projectRank(lead, snapshot)!;
  assert.equal(rank.maps.position, 2);
  assert.equal(rank.local.status, "outside");
  assert.equal(rank.local.depth, 3);
  assert.equal(rank.organic.position, 4);
  assert.equal(rank.organic.checked, day);
  assert.match(rank.mapsUrl, /search\/electrician\/@26.2034,-98.2300,13z/);
  assert.equal(new URL(rank.searchUrl).searchParams.get("q"), "electrician McAllen TX");
  assert.doesNotMatch(rank.mapsUrl + rank.searchUrl, /example|555/i);
  const missing = projectRank(lead, { ...snapshot, maps: "unavailable", local: "no-local", domain: "", organic: "unverified" })!;
  assert.equal(missing.local.status, "no-local");
  assert.equal(missing.organic.status, "unverified");
  assert.equal(missing.maps.status, "unavailable");
  assert.equal(projectRank({ ...lead, kind: "Permit", name: "New Cafe", service: "Commercial cleaning" })?.keyword, "coffee shop");
  assert.equal(projectRank({ ...lead, kind: "Permit", name: "New Co", service: "Commercial cleaning" }), undefined);
  for (const change of [{ rankKeyword: "emergency electrician" }, { id: "other" }, { name: "Other Electric" },
    { cities: ["Mission"] as Lead["cities"] }]) {
    assert.equal(projectRank({ ...lead, ...change }, snapshot)?.maps.status, "pending");
  }
  const changed = projectRank({ ...lead, rankDomain: "other.org" }, snapshot)!;
  assert.equal(changed.maps.position, 2);
  assert.equal(changed.organic.status, "pending");
});
test("incomplete evidence is not a negative or a position", () => {
  assert.equal(rankDomain.parse("https://WWW.Example.org/about?tracking=1"), "example.org");
  for (const input of ["https://example.org@other.com", "facebook.com/test", "javascript:alert(1)", "maps.google.com", "localhost"])
    assert.equal(rankDomain.safeParse(input).success, false);
  for (const change of [{ maps: [13, 12] }, { maps: [null, 0] }, { local: [4, 4] }, { organic: [0, 10] },
    { organic: [null, 10], domain: "" }, { checked: "2027-01-01" }, { keyword: "" }, { draft: "text" }])
    assert.throws(() => parseRankBatch(JSON.stringify([{ ...snapshot, ...change }]), now));
  assert.throws(() => parseRankBatch(JSON.stringify([snapshot, snapshot]), now));
});
test("owner rank delivery is private, independent of edits and safe across restarts and new leads", async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [org] = await db.insert(schema.organizations).values({ name: "Home", slug: "home" }).returning();
  const [owner] = await db.insert(schema.users).values({ orgId: org.id, name: "Owner",
    role: "admin", siteAdmin: true, email: "owner@example.org", passwordHash: "" }).returning();
  const session = { org, user: { ...owner, role: "admin" as const }, home: null, siteAdmin: true, hidden: [] };
  const original = process.env;
  process.env = { ...original, STEWARD_OWNER_FEED: "", STEWARD_OWNER_CALLS: "" };
  t.after(() => { process.env = original; });
  const sync = (raw = "") => syncOwnerRanks(db, now, raw);
  const read = () => ownerBook(db, session);
  assert.equal(await sync(staged), undefined);
  await db.insert(schema.ownerBinding).values({ orgId: org.id, ownerId: owner.id });
  await assert.rejects(ownerBook(db, null));
  await importCards(db, session, JSON.stringify([card]));
  assert.equal((await sync())?.pending, 1);
  const pending = assess((await read()).leads[0]);
  assert.equal(pending.scores["Website & leads"].score, 1);
  assert.deepEqual(pending.clientTypes, ["Vendor back office"]);
  const rows = () => db.select().from(schema.ownerRecords);
  const queue = async () => (await rows()).find(row => row.key === "rank-queue:daily")!;
  assert.doesNotMatch(JSON.stringify((await queue()).content), /555|about|example.org|Example only/);
  for (const change of [{ name: "Other" }, { city: "Mission" }, { id: "other" }]) {
    assert.equal((await sync(JSON.stringify([{ ...snapshot, ...change }])))?.imported, 0);
  }
  assert.equal((await sync("invalid"))?.invalid, true);
  const runs = await Promise.all([sync(staged), sync(staged)]);
  assert.equal(runs.reduce((n,r) => n + (r?.imported || 0), 0), 1);
  assert.equal((await sync(staged))?.pending, 0);
  assert.equal((await queue()).revision, 2);
  const { leads: [current], problem } = await read();
  assert.equal(problem, false);
  assert.equal(current.rank?.organic.position, 4);
  // The ranking snapshot alone rescored the lead without a progress edit.
  assert.equal(assess(current).scores["Website & leads"].score, 10);
  assert.deepEqual(assess(current).scores.Vendor, pending.scores.Vendor);
  assert.equal(current.revision, 1);
  assert.deepEqual(savedCard(current), card);
  assert.equal((await sync(JSON.stringify([{ ...snapshot, checked: "2026-12-30", maps: [1,12] }])))?.imported, 0);
  const progress = tracking.parse({ ...current, notes: "private", rankKeyword: "electrical contractor" });
  assert.ok(await saveRecord(db, session, "lead:" + card.id, 1, { card, progress }));
  assert.equal((await sync(staged))?.pending, 1);
  assert.equal((await read()).leads[0].rank?.local.status, "pending");
  assert.equal(assess((await read()).leads[0]).scores["Website & leads"].score, 1);
  const fresh = JSON.stringify([{ ...snapshot, keyword: progress.rankKeyword, local: [2, 3] }]);
  assert.equal((await sync(fresh))?.imported, 1);
  process.env.STEWARD_OWNER_FEED = JSON.stringify([{ ...card, id: "feed", name: "Another Electric" }]);
  await importCards(db, session, JSON.stringify([{ ...card, id: "later", name: "Later Electric" }]));
  assert.equal((await sync())?.pending, 2);
  const saved = (await read()).leads.find(l => l.id === card.id)!;
  assert.equal(saved.notes, "private");
  assert.equal(saved.rank?.local.position, 2);
  assert.equal(assess(saved).scores["Website & leads"].score, 6);
  assert.equal(saved.revision, 2);
  assert.ok(await saveRecord(db, session, "lead:later", 1, { card: { ...card, id: "later", name: "Later Electric" },
    progress: { ...initial, blocked: true } }));
  assert.equal((await sync())?.pending, 1);
  await db.update(schema.users).set({ active: false }).where(eq(schema.users.id, owner.id));
  assert.equal(await sync(staged), undefined);
});
