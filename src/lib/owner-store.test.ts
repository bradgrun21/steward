import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { ZodError } from "zod";
import { getDb, schema, type DB } from "@/db";
import type { Session } from "./auth";
import { orgData } from "./backup";
import { blank, initial, opportunity, readFeed } from "./owner-model";
import { ownerScope } from "./owner-scope";
import { ownerBook, portfolio, saveRecord, importCards } from "./owner-store";

const card = opportunity.parse({
  id: "clean-1",
  name: "Example School",
  cities: ["Mission"],
  service: "Final cleaning",
  kind: "Subcontract",
  reason: "Site turnover",
  checked: "2026-12-27",
  email: "bids@example.org",
});

test("feed rejects ambiguous IDs, bad dates, unsupported cities and unsafe contact routes", () => {
  assert.deepEqual(readFeed(undefined), { cards: [], problem: false });
  for (const raw of [
    "{",
    JSON.stringify([card, card]),
    ...[
      { checked: "2026-02-31" },
      { cities: ["Elsewhere"] },
      { email: "" },
      { portal: "http://example.org" },
      { portal: "https://user@example.org/" },
      { sources: [{ label: "Unsafe", href: "javascript:alert(1)" }] },
      { email: "bids@example.org\r\nBcc:someone@example.org" },
    ].map((change) => JSON.stringify([card, { ...card, id: "second", ...change }])),
  ])
    assert.deepEqual(readFeed(raw), { cards: [], problem: true });
});

test("owner workspace", async (t) => {
  // Share a single migrated in-memory database across the sequential subtests.
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, users, locations, vendors, workOrders, projects, ownerRecords } = schema;
  const [home, client, empty] = await db
    .insert(organizations)
    .values([
      { name: "Home", slug: "home" },
      { name: "Client", slug: "client", eventsToken: "fixture-events", billsToken: "fixture-bills" },
      { name: "Empty", slug: "empty" },
    ])
    .returning();
  const [owner, other] = await db
    .insert(users)
    .values([
      {
        orgId: home.id,
        name: "Owner",
        email: "owner@example.org",
        role: "admin",
        siteAdmin: true,
        passwordHash: "fixture-hash",
      },
      { orgId: home.id, name: "Other", email: "other@example.org", role: "admin", siteAdmin: true, passwordHash: "" },
      { orgId: client.id, name: "Client", email: "buyer@example.org", role: "client", passwordHash: "" },
      { orgId: client.id, name: "Inactive", email: "inactive@example.org", active: false, passwordHash: "" },
    ])
    .returning();
  const session: Session = {
    user: { ...owner, role: "admin" },
    org: home,
    siteAdmin: true,
    home: null,
    hidden: [],
  };
  const switched: Session = { ...session, org: client, home, user: { ...session.user, orgId: client.id } };
  const scope = { ownerId: owner.id, orgId: home.id };
  assert.equal(await ownerScope(session, db), null);
  await db.insert(schema.ownerBinding).values(scope);

  const original = process.env;
  process.env = { ...original, STEWARD_OWNER_FEED: "" };
  t.after(() => {
    process.env = original;
  });
  t.beforeEach(async () => {
    process.env.STEWARD_OWNER_FEED = "";
    await db.delete(ownerRecords);
  });

  await t.test("access requires the pinned owner, both admin flags and the home organization", async () => {
    assert.deepEqual(await ownerScope(session, db), scope);
    assert.equal(await ownerScope({ ...session, org: client, user: { ...session.user, orgId: client.id } }, db), null);
    const denied: (Session | null)[] = [
      null,
      switched,
      { ...session, siteAdmin: false },
      ...[
        { id: other.id },
        { siteAdmin: false },
        { orgId: client.id },
        { active: false },
        { role: "staff" as const },
      ].map((change) => ({ ...session, user: { ...session.user, ...change } })),
    ];
    for (const s of denied) {
      assert.equal(await ownerScope(s, db), null);
      await assert.rejects(ownerBook(db, s), /No access/);
      await assert.rejects(portfolio(db, s), /No access/);
      await assert.rejects(saveRecord(db, s, "client:" + client.id, 0, blank), /No access/);
    }
    assert.deepEqual(await db.select().from(ownerRecords), []);
  });

  await t.test("only the owner can import and duplicates preserve progress", async () => {
    const raw = JSON.stringify([card]);
    await assert.rejects(importCards(db, switched, raw), /No access/);
    assert.equal(await importCards(db, session, JSON.stringify([card, card])), null);
    assert.equal(await importCards(db, session, raw), 1);
    const key = "lead:" + card.id;
    assert.equal(await saveRecord(db, session, key, 1, { card, progress: { ...initial, notes: "Keep" } }), true);
    assert.equal(await importCards(db, session, raw), 0);
    assert.equal((await ownerBook(db, session)).leads[0].notes, "Keep");
  });
  await t.test("large private imports keep all matches and are safe to repeat", async () => {
    const raw = JSON.stringify(Array.from({ length: 521 }, (_, i) => ({ ...card, id: "example-" + i })));
    assert.equal(await importCards(db, session, raw), 521);
    assert.equal(await importCards(db, session, raw), 0);
    assert.equal((await ownerBook(db, session)).leads.length, 521);
  });

  await t.test("profiles are scoped by owner and home organization, including conflicting keys", async () => {
    const key = "client:" + client.id;
    const details = { ...blank, fee: "125.50", notes: "Private" };
    await db.insert(ownerRecords).values([
      { ...scope, key, ownerId: other.id, content: { ...blank, notes: "Other owner" } },
      { ...scope, key, orgId: client.id, content: { ...blank, notes: "Other org" } },
    ]);
    assert.equal((await ownerBook(db, session)).profiles.size, 0);
    assert.equal(await saveRecord(db, session, key, 1, details), false);
    assert.equal(await saveRecord(db, session, key, 0, details), true);
    assert.deepEqual((await ownerBook(db, session)).profiles.get(client.id), { details, revision: 1 });
    const rows = await db.select().from(ownerRecords);
    assert.equal(rows.length, 3);
    assert.ok(rows.every((row) => row.revision === 1));
  });

  await t.test("one writer wins a revision, refreshed feed preserves progress and removed cards survive", async () => {
    process.env.STEWARD_OWNER_FEED = JSON.stringify([card]);
    const key = "lead:" + card.id;
    const progress = { ...initial, stage: "Contacted", clientId: client.id };
    const content = { card, progress };
    assert.deepEqual((await ownerBook(db, session)).leads, [{ ...card, ...initial, revision: 0 }]);
    assert.equal(await saveRecord(db, session, key, 0, content), true);
    assert.equal(await saveRecord(db, session, key, 0, content), false);
    const writes = await Promise.all(
      ["A", "B"].map((notes) => saveRecord(db, session, key, 1, { card, progress: { ...progress, notes } })),
    );
    assert.equal(writes.filter(Boolean).length, 1);
    const saved = { ...card, ...progress, notes: writes[0] ? "A" : "B", revision: 2 };
    assert.equal(await saveRecord(db, session, key, 1, content), false);
    process.env.STEWARD_OWNER_FEED = JSON.stringify([{ ...card, name: "Updated" }]);
    assert.deepEqual((await ownerBook(db, session)).leads, [{ ...saved, name: "Updated" }]);
    process.env.STEWARD_OWNER_FEED = "[]";
    assert.deepEqual((await ownerBook(db, session)).leads, [saved]);
    process.env.STEWARD_OWNER_FEED = "{";
    const book = await ownerBook(db, session);
    assert.equal(book.problem, true);
    assert.deepEqual(book.leads, [saved]);
  });

  await t.test("rejects invalid writes and isolates corrupt stored records", async () => {
    const key = "lead:" + card.id;
    const content = { card, progress: initial };
    for (const revision of [-1, 1.5, NaN, Infinity]) {
      assert.equal(await saveRecord(db, session, key, revision, content), false);
    }
    assert.equal(await saveRecord(db, session, "lead:wrong", 0, content), false);
    await assert.rejects(saveRecord(db, session, "client:" + client.id, 0, { ...blank, fee: "-1" }), ZodError);
    await assert.rejects(
      saveRecord(db, session, key, 0, { card, progress: { ...initial, stage: "Invalid" } }),
      ZodError,
    );
    assert.deepEqual(await db.select().from(ownerRecords), []);
    await db.insert(ownerRecords).values([
      { ...scope, key: "lead:wrong", content },
      { ...scope, key: "client:" + client.id, content: {} },
      { ...scope, key: "client:" + empty.id, content: blank },
    ]);
    const book = await ownerBook(db, session);
    assert.equal(book.problem, true);
    assert.deepEqual(book.leads, []);
    assert.deepEqual([...book.profiles.keys()], [empty.id]);
  });

  await t.test("portfolio groups sites, active work and spend without leaking credentials", async () => {
    const orgId = client.id;
    const [site] = await db.insert(locations).values({ orgId, name: "Store" }).returning();
    await db.insert(locations).values([
      { orgId, name: "Closet", parentId: site.id },
      { orgId: home.id, name: "Office" },
    ]);
    await db.insert(vendors).values([
      { orgId, name: "Cleaners", listToken: "fixture-list" },
      { orgId, name: "Retired", active: false },
    ]);
    await db.insert(projects).values([
      { orgId, name: "Refurbish" },
      { orgId, name: "Complete", status: "done" },
    ]);
    await db.insert(workOrders).values([
      { orgId, number: 1, title: "Mop", invoiceAmount: 23, invoiceCents: 2255, vendorToken: "fixture-job" },
      { orgId, number: 2, title: "Paint", status: "done", invoiceAmount: 10 },
      { orgId, number: 3, title: "Skip", status: "cancelled", invoiceCents: 15000 },
      { orgId, number: 4, title: "Sweep", status: "on_hold", dueDate: "2027-01-02" },
      { orgId: home.id, number: 1, title: "File", status: "in_progress", invoiceCents: 50 },
    ]);
    const accounts = await portfolio(db, session);
    const [buyer, unused, operator] = accounts;
    assert.deepEqual(
      accounts.map((a) => [a.id, a.home, a.cents]),
      [
        [client.id, false, 3255],
        [empty.id, false, 0],
        [home.id, true, 50],
      ],
    );
    assert.deepEqual(
      buyer.contacts.map((p) => p.name),
      ["Client"],
    );
    assert.deepEqual(buyer.sites, ["Store"]);
    assert.deepEqual(
      buyer.orders.map((o) => o.title),
      ["Sweep", "Mop"],
    );
    assert.deepEqual(
      buyer.projects.map((p) => p.name),
      ["Refurbish"],
    );
    assert.deepEqual(
      buyer.vendors.map((v) => v.name),
      ["Cleaners"],
    );
    assert.deepEqual(operator.sites, ["Office"]);
    assert.deepEqual(
      operator.orders.map((o) => o.title),
      ["File"],
    );
    assert.deepEqual(
      [unused.orders, unused.contacts, unused.projects, unused.vendors, unused.sites],
      [[], [], [], [], []],
    );
    assert.doesNotMatch(JSON.stringify(accounts), /fixture-|passwordHash|tokenVersion/);
  });

  await t.test("neither home nor client backup exports private profiles or leads", async (t) => {
    // orgData resolves the DB through the application cache. Pin it to this test instance.
    const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
    const previous = cache.__stewardDb;
    cache.__stewardDb = Promise.resolve(db);
    t.after(() => {
      if (previous) cache.__stewardDb = previous;
      else delete cache.__stewardDb;
    });
    assert.equal(await getDb(), db);
    assert.equal(await saveRecord(db, session, "client:" + client.id, 0, { ...blank, notes: "Private note" }), true);
    assert.equal(await saveRecord(db, session, "lead:" + card.id, 0, { card, progress: initial }), true);
    for (const org of [home, client]) {
      const backup = await orgData(org);
      assert.ok(backup.tables.users.length > 0);
      assert.equal("owner_records" in backup.tables, false);
      assert.equal("owner_binding" in backup.tables, false);
      assert.doesNotMatch(JSON.stringify(backup), /Private note|Example School|fixture-hash/);
    }
  });
});
