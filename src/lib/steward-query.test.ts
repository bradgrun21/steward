import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { readSteward } from "./steward-query";

test("one search respects the current user, selected scope and approved records", async t => {
  const client = new PGlite();
  t.after(() => client.close());
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const orgId = randomUUID(), other = randomUUID(), userId = randomUUID();
  const buildingId = randomUUID(), room = randomUUID(), asset = randomUUID(), cabinet = randomUUID();
  const staff = { org: { id: orgId }, user: { active: true, role: "staff" as const, id: userId, orgId }, hidden: [], home: null };
  const admin = { ...staff, user: { ...staff.user, role: "admin" as const } };
  const env = {
    STEWARD_ASSIST_ENABLED: "true", STEWARD_ASSIST_ORG_ID: orgId,
    STEWARD_ASSIST_BUILDING_ID: buildingId, STEWARD_ASSIST_USER_IDS: userId,
    STEWARD_INVENTORY_ENABLED: "true", STEWARD_MISSION_NORTH_ID: buildingId,
  };
  const ask = t.mock.fn(async (question: string) => ({ matches: [], answer: question, refs: { "7": "job" } }));
  const lookup = (question: string, path = "") => readSteward(db, admin, question, path, ask, env);
  await db.insert(schema.organizations).values([
    { id: orgId, name: "Test", slug: "test" }, { id: other, name: "Other", slug: "other" },
  ]);
  await db.insert(schema.users).values({ id: userId, name: "Test", email: "test@example.com", passwordHash: "", orgId });
  await db.insert(schema.locations).values([
    { id: buildingId, orgId, name: "North" }, { id: room, parentId: buildingId, orgId, name: "Lobby" },
  ]);
  await db.insert(schema.assets).values({ id: asset, orgId, name: "Projector", locationId: room, code: "ABC" });
  await db.insert(schema.storagePlaces).values({
    id: cabinet, orgId, proposedBy: userId, reviewedBy: userId, locationId: room, name: "AV rack", normalized: "av rack",
  });
  const item = { orgId, proposedBy: userId, reviewedBy: userId, buildingId, storageId: cabinet,
    category: "Batteries", spot: "Shelf 1", state: "approved" as const };
  await db.insert(schema.inventoryEntries).values([
    { ...item, name: "AA batteries", quantity: 12, unit: "packs" }, { ...item, name: "AAA batteries" },
    { ...item, name: "Lamp", state: "pending", reviewedBy: null },
    ...Array.from({ length: 11 }, (_, i) => ({ ...item, name: "Cable " + i })),
  ]);
  const id = randomUUID();
  await db.insert(schema.workOrders).values([
    { id, orgId, number: 7, title: "Repair window", vendorToken: "never return" },
    { orgId: other, number: 7, title: "Other job" }, { orgId: other, number: 8, title: "Private job" },
  ]);

  await t.test("supplies, empty results and scoped lists never fall back to AI", async () => {
    const result = await readSteward(db, staff, "Where do we keep AA batteries?", "", ask, env);
    assert.deepEqual(result.matches.map(m => m.title), ["AA batteries"]);
    assert.match(result.matches[0].detail, /Lobby.*AV rack.*Shelf 1/);
    assert.match(result.matches[0].detail, /12 packs$/);
    for (const query of ["How many AA batteries do we have?", "How many AA batteries are left?", "What's the count for AA batteries?"]) {
      assert.deepEqual(await lookup(query), result);
    }
    assert.equal((await lookup("rack")).matches[0].source, "Storage location");
    assert.match((await lookup("#7", "/locations/" + room)).error ?? "", /filter/);
    const page = await lookup("", "/locations/" + room);
    assert.equal(page.matches.length, 10);
    assert.equal(page.more, true);
    assert.equal((await lookup("Projector")).matches[0].href, "/assets/" + asset);
    assert.deepEqual((await lookup("", "/assets/" + asset)).matches.map(m => m.title), ["Projector"]);
    for (const query of ["Lamp", "Where are the C batteries?", "Where do we keep TP?", "new filters",
      "Where is the maintenance ladder?", "How many maintenance carts do we have?", "AC filters", "maintenance cart"]) {
      assert.deepEqual((await lookup(query)).matches, []);
    }
    const away = "/locations/" + randomUUID();
    for (const query of ["", "AA", "#7", "Which unit has cost the most?"]) {
      assert.deepEqual((await lookup(query, away)).matches, []);
    }
    assert.equal(ask.mock.callCount(), 0);
  });

  await t.test("direct work order results need tab access and reveal only the current organization's summary", async () => {
    for (const text of ["#7", "WO 7", "work order #7"]) {
      assert.deepEqual((await readSteward(db, staff, text, "", ask, env)).matches, [{
        title: "#7 · Repair window", source: "Work order", detail: "Open · Normal priority", href: "/work-orders/" + id,
      }]);
    }
    assert.deepEqual((await readSteward(db, { ...staff, hidden: ["work-orders"] }, "#7", "", ask, env)).matches, []);
    assert.deepEqual((await lookup("#8")).matches, []);
    assert.deepEqual((await lookup("#999999999999999")).matches, []);
    assert.equal(ask.mock.callCount(), 0);
  });

  await t.test("invalid input, hidden tabs and switched clients cannot expand the pilot", async () => {
    for (const path of ["/locations/no", "/assets/" + asset + "/extra", " ", null]) {
      assert.ok((await readSteward(db, admin, "What is overdue?", path, ask, env)).error);
    }
    for (const question of ["  ", {}, "spent ".repeat(200)]) {
      assert.ok((await readSteward(db, admin, question, "", ask, env)).error);
    }
    for (const session of [{ ...staff, hidden: ["assets"] }, { ...admin, home: {} },
      { ...admin, user: { ...admin.user, active: false } }, { ...admin, org: { id: other } }]) {
      assert.deepEqual((await readSteward(db, session, "AA batteries", "", ask, env)).matches, []);
    }
    assert.equal(ask.mock.callCount(), 0);
  });

  await t.test("business questions require admin access and configured Ask, with or without pilot access", async () => {
    const question = "What did we spend on HVAC this year?";
    await readSteward(db, staff, question, "", ask, env);
    await readSteward(db, admin, question, "", null, env);
    assert.equal(ask.mock.callCount(), 0);
    const queries = [question, "What's open right now and oldest?", "What’s still open?", "Which unit has cost the most?",
      "Which inspections are due?", "When were the HVAC filters last serviced?", "Find overdue inspections", "Which AC units are in the North Building?", "Who is our HVAC vendor?",
      "What did we spend on batteries at the Edinburg store?"];
    for (const query of queries) {
      assert.deepEqual(await lookup(query), { matches: [], answer: query, refs: { "7": "job" } });
    }
    const ordinary = "Show the rooftop units";
    assert.equal((await readSteward(db, admin, ordinary, "", ask, {})).answer, ordinary);
    assert.equal(ask.mock.callCount(), queries.length + 1);
  });
});
