import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { initial, opportunity, tracking } from "./owner-model";
import { mapCenters } from "./owner-rank";
import { syncOwnerRanks } from "./owner-rank-job";
import { importCards, ownerBook, savedCard, saveRecord } from "./owner-store";
import { discoverySearches, readVisibility } from "./owner-visibility-store";

const today = "2026-12-31";
const now = new Date(today + "T18:00:00Z");
const card = opportunity.parse({
  id: "fixture-electric", name: "Example Electric", kind: "Prospect", cities: ["McAllen"],
  service: "Electrical contractor", reason: "Test fixture", checked: "2026-10-01", phone: "+1 (956) 555-0189",
});
const identity = { name: card.name, city: card.cities[0], keyword: "electrician" };
const profile = {
  ...identity, placeId: "ChIJ00000000000000000001", checked: today, rating: 4.9, total: 201, web: "No site found",
};
const observation = { ...profile, id: card.id };
const rank = {
  ...identity, id: card.id, checked: today, maps: [2, 12], local: [2, 3], organic: "unverified",
};
const discovery = { ...profile, phone: "956-555-0189", maps: [2, 12] };

test("private Google visibility tracking", async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [org] = await db.insert(schema.organizations).values({ name: "Home", slug: "home" }).returning();
  const [owner, other] = await db.insert(schema.users).values(["owner", "other"].map(name => ({
    orgId: org.id, name, email: name + "@example.org", passwordHash: "", role: "admin" as const, siteAdmin: true,
  }))).returning();
  const session = { org, user: { ...owner, role: "admin" as const }, home: null, siteAdmin: true, hidden: [] };
  const original = process.env;
  process.env = { ...original, STEWARD_OWNER_FEED: "", STEWARD_OWNER_CALLS: "" };
  t.after(() => { process.env = original; });
  const read = () => readVisibility(db, session, today);
  const sync = (checks: unknown[], ranks: unknown[] = []) =>
    syncOwnerRanks(db, now, ranks.length ? JSON.stringify(ranks) : "", checks.length ? JSON.stringify(checks) : "");
  const add = () => importCards(db, session, JSON.stringify([card]));
  const records = () => db.select().from(schema.ownerRecords).orderBy(schema.ownerRecords.key);
  t.beforeEach(async () => { await db.delete(schema.ownerRecords); });
  await sync([discovery]);
  assert.deepEqual(await records(), []);
  await db.insert(schema.ownerBinding).values({ ownerId: owner.id, orgId: org.id });

  await t.test("only the bound owner sees the queue, and a new lead has no fabricated data", async () => {
    await add();
    await sync([]);
    await assert.rejects(readVisibility(db, null, today));
    await assert.rejects(readVisibility(db, { ...session, user: { ...session.user, id: other.id } }, today));
    const { rows, pending } = await read();
    assert.equal(pending, 1);
    assert.equal(rows[0].id, card.id);
    assert.equal(rows[0].total, null);
    assert.equal(rows[0].change, null);
    assert.deepEqual(rows[0].windows.map(w => w.kind), ["pending", "pending", "pending"]);
  });

  await t.test("dated reviews include both endpoints, count same-day reviews and differ from net growth", async () => {
    await add();
    const checked = "2026-12-01";
    await sync([{ ...observation, checked, total: 200 }], [{ ...rank, checked, maps: [8, 12] }]);
    const dates = [today, today, "2026-12-02", "2026-12-01", "2026-11-02", "2026-11-01", "2026-10-03", "2026-10-02"];
    await sync([{ ...observation, dates }], [rank]);
    const [row] = (await read()).rows;
    assert.equal(row.contractor, true);
    assert.equal(row.eligible, true);
    assert.equal(row.total, 201);
    assert.equal(row.change, 6);
    assert.deepEqual(row.history.map(item => [item.date, item.total, item.maps]), [[today, 201, "#2"], [checked, 200, "#8"]]);
    assert.deepEqual(row.windows.map(w => [w.days, w.count, w.kind, w.asOf]), [
      [30, 3, "new", today], [60, 5, "new", today], [90, 7, "new", today],
    ]);
    // Maps, volume, stars, then three separate groups of 3, 2 and 2 reviews.
    assert.equal(row.score, 32 + 25 + 14 + 9 + 2 + 2);
    const before = await records();
    await sync([{ ...observation, dates }], [rank]);
    await sync([]);
    assert.deepEqual(await records(), before);
    assert.deepEqual((await read()).rows, [row]);
    const [stale] = (await readVisibility(db, session, "2027-03-02")).rows;
    assert.equal(stale.score, null);
    assert.equal(stale.eligible, false);
    assert.deepEqual(stale.history, row.history);
  });

  await t.test("without review dates only exact baselines yield a net change, including losses", async () => {
    await add();
    await sync([{ ...observation, checked: "2026-10-02", total: 180 }]);
    await sync([{ ...observation, checked: "2026-11-02", total: 185 }]);
    await sync([{ ...observation, checked: "2026-12-01", total: 203 }]);
    await sync([observation], [rank]);
    const [row] = (await read()).rows;
    assert.deepEqual(row.windows.map(w => [w.days, w.count, w.kind]), [
      [30, -2, "net"], [60, null, "pending"], [90, 21, "net"],
    ]);
    assert.equal(row.score, 32 + 25 + 14, "net changes cannot earn points for dated reviews");
  });

  await t.test("partial dates give lower bounds only where the sample ends inside the window", async () => {
    await add();
    await sync([{ ...observation, dates: [today, "2026-11-12"] }], [rank]);
    const [row] = (await read()).rows;
    assert.deepEqual(row.windows.map(w => [w.days, w.count, w.kind]), [
      [30, 1, "new"], [60, 2, "minimum"], [90, 2, "minimum"],
    ]);
  });

  await t.test("invalid review evidence neither contaminates the profile nor prevents a valid rank update", async () => {
    await add();
    for (const invalid of [
      { checked: "2027-01-01" }, { dates: ["2027-01-01"] }, { dates: ["2026-12-01", today] },
      { total: 1, dates: [today, today] }, { rating: 7 },
    ]) {
      assert.equal((await sync([{ ...observation, ...invalid }], [rank]))?.invalidVisibility, true);
    }
    const { rows: [row], pending } = await read();
    assert.equal(row.maps, "#2");
    assert.equal(row.total, null);
    assert.equal(pending, 1);
    await sync([observation]);
    assert.equal((await read()).pending, 0);
  });

  await t.test("the daily worker requeues both checks, keeps ranks separate by keyword and retires a site discovery", async () => {
    await add();
    await sync([{ ...observation, dates: [today] }], [rank]);
    const queued = async () => (await records()).find(row => row.key === "rank-queue:daily")?.content;
    await syncOwnerRanks(db, new Date("2027-01-06T18:00:00Z"), "", "");
    assert.deepEqual(await queued(), []);
    await syncOwnerRanks(db, new Date("2027-01-07T18:00:00Z"), "", "");
    assert.equal((await read()).pending, 1);
    assert.equal((await queued() as unknown[]).length, 1);
    const next = { checked: "2027-01-07", keyword: "electrical contractor" };
    await syncOwnerRanks(db, new Date("2027-01-07T18:00:00Z"),
      JSON.stringify([{ ...rank, ...next, maps: [1, 12] }]),
      JSON.stringify([{ ...observation, ...next, web: "Website", total: 202 }]));
    const [row] = (await readVisibility(db, session, next.checked)).rows;
    assert.equal(row.eligible, false);
    assert.equal(row.maps, "#1");
    assert.equal(row.change, null);
    assert.deepEqual(await queued(), []);
    assert.equal(row.history[1].maps, "");
  });

  await t.test("a conflicting website suppresses the no-site opportunity and preserves owner edits", async () => {
    await add();
    await sync([observation], [rank]);
    const progress = { ...initial, notes: "Keep private", findings: { site: "Mobile", trade: "Trade", web: "Website" } };
    assert.ok(await saveRecord(db, session, "lead:" + card.id, 1, { card, progress }));
    await sync([observation], [rank]);
    const [row] = (await read()).rows;
    assert.equal(row.eligible, false);
    assert.doesNotMatch(JSON.stringify(row), /Keep private|555-0189/);
    const { leads, problem } = await ownerBook(db, session);
    assert.equal(problem, false);
    assert.equal(leads[0].revision, 2);
    assert.deepEqual(tracking.parse(leads[0]), progress);
  });

  await t.test("a known domain alone rules out the no-site list", async () => {
    await add();
    await sync([observation], [{ ...rank, domain: "example.org" }]);
    assert.equal((await read()).rows[0].eligible, false);
  });

  await t.test("a shared phone suppresses discovery even with a different name and formatting", async () => {
    await add();
    await sync([{ ...discovery, name: "Other Example Electrical" }]);
    const { leads } = await ownerBook(db, session);
    assert.deepEqual(leads.map(l => l.id), [card.id]);
    assert.equal((await read()).rows[0].total, null);
  });

  await t.test("repeated discovery imports once and never restores a removed contractor", async () => {
    await Promise.all([sync([discovery]), sync([discovery])]);
    const { leads, problem } = await ownerBook(db, session);
    assert.equal(problem, false);
    assert.equal(leads.length, 1);
    const [lead] = leads;
    assert.equal(lead.rank?.maps.position, 2);
    assert.equal((await read()).rows[0].total, 201);
    assert.ok(await saveRecord(db, session, "lead:" + lead.id, lead.revision, {
      card: savedCard(lead), progress: { ...tracking.parse(lead), removed: true },
    }));
    await sync([discovery]);
    const book = await ownerBook(db, session);
    assert.deepEqual(book.leads, []);
    assert.deepEqual(book.removed.map(l => l.id), [lead.id]);
    assert.deepEqual((await read()).rows, []);
  });
});

test("discovery rotates over every city and trade without repeating a pair during a cycle", () => {
  const day = Date.parse("2026-12-31");
  const cycle = Array.from({ length: Object.keys(mapCenters).length * 5 }, (_, i) =>
    discoverySearches(new Date(day + 86400000 * i).toISOString().slice(0, 10))).flat();
  assert.equal(new Set(cycle.map(row => row.city)).size, Object.keys(mapCenters).length);
  assert.equal(new Set(cycle.map(row => row.keyword)).size, 20);
  assert.equal(new Set(cycle.map(row => row.city + "/" + row.keyword)).size, cycle.length);
});
