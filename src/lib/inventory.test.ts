import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { inventoryScope } from "./inventory";
import { listItems, propose, review, verifiedInventory } from "./inventory-data";

test("Palm Valley directory requires explicit sites, membership and human review", async () => {
  const orgId = randomUUID(), id = randomUUID(), buildingId = randomUUID(), other = randomUUID();
  const session = { user: { id, orgId, active: true }, org: { id: orgId }, hidden: [], home: null };
  const env = { STEWARD_INVENTORY_ENABLED: "true", STEWARD_ASSIST_USER_IDS: id,
    STEWARD_ASSIST_ORG_ID: orgId, STEWARD_MISSION_NORTH_ID: buildingId, STEWARD_EDINBURG_ID: other };
  assert.equal(inventoryScope(session, {}), null);
  assert.equal(inventoryScope({ ...session, home: {} }, env), null);
  assert.equal(inventoryScope(session, { ...env, STEWARD_EDINBURG_ID: buildingId }), null);
  const staff = inventoryScope(session, env)!;
  assert.deepEqual(staff.buildings.map(b => b.campus), ["Mission Campus", "Edinburg Campus"]);
  const admin = inventoryScope(session, { ...env, STEWARD_INVENTORY_REVIEWER_IDS: id })!;
  const client = new PGlite();
  try {
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    await db.insert(schema.organizations).values({ id: orgId, name: "Test", slug: "test" });
    await db.insert(schema.locations).values(staff.buildings.map(b => ({ id: b.id, name: b.name, orgId })));
    assert.ok(await verifiedInventory(db, staff));
    assert.equal(await verifiedInventory(db, { ...staff, orgId: randomUUID() }), null);
    const item = { name: "AA", category: "Batteries", spot: "Bin A", buildingId, notes: "", replaces: null };
    assert.equal(await propose(db, staff, { ...item, buildingId: randomUUID() }), false);
    assert.ok(await propose(db, staff, item));
    const [first] = await listItems(db, staff);
    assert.equal(first.state, "pending");
    assert.equal(await review(db, staff, first.id, "approved"), false);
    assert.ok(await review(db, admin, first.id, "approved"));
    for (const spot of ["Bin B", "Bin C"]) assert.ok(await propose(db, staff, { ...item, spot, replaces: first.id }));
    const changes = (await listItems(db, staff)).filter(r => r.state === "pending");
    assert.ok(await review(db, admin, changes[0].id, "approved"));
    assert.equal(await review(db, admin, changes[1].id, "approved"), false);
    assert.ok(await review(db, admin, changes[1].id, "rejected"));
    assert.equal((await listItems(db, staff)).length, 1);
    assert.ok(await review(db, admin, changes[0].id, "archived"));
    assert.deepEqual(await listItems(db, staff), []);
  } finally { await client.close(); }
});
