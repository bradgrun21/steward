import { searchRecords } from "./assist-search";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { pilotScope } from "./assist-pilot";
import { pilotEquipment } from "./assist-equipment";

const org = { id: randomUUID() };
const user = { id: randomUUID(), active: true, orgId: org.id };
const session = { user, org, hidden: [], home: null };
const buildingId = randomUUID();
const env = {
  STEWARD_ASSIST_ENABLED: "true",
  STEWARD_ASSIST_ORG_ID: org.id,
  STEWARD_ASSIST_BUILDING_ID: buildingId,
  STEWARD_ASSIST_USER_IDS: randomUUID() + ", " + user.id,
};

test("pilot requires explicit, valid configuration", () => {
  assert.deepEqual(pilotScope(session, env), { orgId: org.id, buildingId });
  assert.equal(pilotScope(session, {}), null);
  for (const field of Object.keys(env)) {
    assert.equal(pilotScope(session, { ...env, [field]: "invalid" }), null);
  }
});

test("pilot rejects hidden sources, inactive users, switched clients and mismatched grants", () => {
  for (const tab of ["assets", "locations"]) {
    assert.equal(pilotScope({ ...session, hidden: [tab] }, env), null);
  }
  for (const change of [{ active: false }, { orgId: randomUUID() }, { id: randomUUID() }]) {
    assert.equal(pilotScope({ ...session, user: { ...user, ...change } }, env), null);
  }
  assert.equal(pilotScope({ ...session, home: {} }, env), null);
  assert.equal(pilotScope(session, { ...env, STEWARD_ASSIST_ORG_ID: randomUUID() }), null);
});

test("migrated pilot includes root and rooms but excludes other buildings, clients and private fields", async () => {
  const client = new PGlite();
  try {
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    const other = randomUUID(), room = randomUUID(), annex = randomUUID(), foreign = randomUUID();
    await db.insert(schema.organizations).values([
      { ...org, name: "Demo", slug: "demo" }, { id: other, name: "Other", slug: "other" },
    ]);
    await db.insert(schema.locations).values([
      { id: buildingId, orgId: org.id, name: "Main" },
      { id: room, orgId: org.id, name: "Lobby", parentId: buildingId },
      { id: annex, orgId: org.id, name: "Annex" },
      { id: foreign, orgId: other, name: "Lobby", parentId: buildingId },
    ]);
    const item = { name: "Fan", orgId: org.id, notes: "Private", replacementCost: 500 };
    await db.insert(schema.assets).values([
      { ...item, code: "ROOT", locationId: buildingId },
      { ...item, code: "ROOM", locationId: room },
      { ...item, code: "AWAY", locationId: annex },
      { ...item, code: "NONE" },
      { ...item, code: "GONE", status: "retired", locationId: room },
      { ...item, code: "BAD1", locationId: foreign },
      { ...item, code: "BAD2", locationId: room, orgId: other },
    ]);
    const find = (path: string) => searchRecords(db, { orgId: org.id, buildingId }, null, "fan", path);
    assert.equal((await find("/locations/" + room)).length, 1);
    assert.deepEqual(await find("/locations/" + annex), []);
    assert.deepEqual(await find("/assets/" + randomUUID()), []);
    assert.equal((await find("")).length, 2);
    const rows = await pilotEquipment(db, { orgId: org.id, buildingId });
    assert.deepEqual(rows.map((a) => a.code).sort(), ["ROOM", "ROOT"]);
    assert.deepEqual(Object.keys(rows[0]).sort(), ["building","code","location","manufacturer","model","name"]);
    assert.deepEqual(await pilotEquipment(db, { orgId: org.id, buildingId: room }), []);
  } finally {
    await client.close();
  }
});
