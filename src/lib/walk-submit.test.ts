import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { decidePlace, listItems, review, storageList, suggestPlace } from "./inventory-data";
import { proposeWalk } from "./walk-submit";

test("walks validate the whole batch, submit for review and tolerate lost responses", async t => {
  const client = new PGlite();
  t.after(() => client.close());
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const orgId = randomUUID(), otherOrg = randomUUID();
  const buildingId = randomUUID(), otherSite = randomUUID(), room = randomUUID(), foreign = randomUUID();
  const buildings = [buildingId, otherSite].map(id => ({ id, campus: "Test", name: id }));
  const scope = { buildings, userId: randomUUID(), reviewer: true, orgId };
  await db.insert(schema.organizations).values([
    { id: orgId, name: "Test", slug: "test" }, { id: otherOrg, name: "Other", slug: "other" },
  ]);
  await db.insert(schema.locations).values([
    ...buildings.map(({ id, name }) => ({ id, name, orgId })),
    { id: room, name: "Office", orgId, parentId: buildingId },
    { id: foreign, name: "Elsewhere", orgId: otherOrg },
  ]);
  const item = { id: randomUUID(), buildingId, name: "AAA batteries", category: "Batteries",
    spot: "Bin 1", notes: "", storageId: null, replaces: null };
  const next = { ...item, id: randomUUID(), name: "AA batteries" };
  const submit = (rows: unknown) => proposeWalk(db, scope, rows);
  const count = async () => (await listItems(db, scope)).length;

  assert.equal((await proposeWalk(db, null, [item])).ok, false);
  for (const rows of [
    null, [], Array.from({ length: 31 }, (_, i) => ({ ...item, id: randomUUID(), name: String(i) })),
    [item, { ...next, replaces: item.id }], [item, { ...next, name: "" }],
    [item, { ...next, id: item.id }], [item, { ...next, name: " aaa  BATTERIES ", spot: " bin 1 " }],
    [item, { ...next, buildingId: foreign }], [item, { ...next, storageId: randomUUID() }],
  ]) assert.equal((await submit(rows)).ok, false);
  const wrongScope = { ...scope, buildings: [{ ...buildings[0], id: foreign }] };
  assert.equal((await proposeWalk(db, wrongScope, [{ ...item, buildingId: foreign }])).ok, false);
  assert.equal(await count(), 0);

  await suggestPlace(db, scope, room, "Cabinet");
  const [place] = await storageList(db, scope);
  const linked = { ...next, storageId: place.id };
  assert.equal((await submit([item, linked])).ok, false);
  await decidePlace(db, scope, place.id, "approve");
  assert.equal((await submit([item, { ...linked, buildingId: otherSite }])).ok, false);
  assert.equal(await count(), 0);

  const rows = [{ ...item, state: "approved", orgId: otherOrg, reviewedBy: randomUUID() }, linked];
  const result = { ok: true, count: 2 };
  assert.deepEqual(await submit(rows), result);
  assert.deepEqual(await submit(rows), result);
  assert.equal(await count(), 2);
  const records = await db.select().from(schema.inventoryEntries);
  assert.ok(records.every(r => r.state === "pending" && !r.reviewedBy && r.proposedBy === scope.userId && r.orgId === orgId));
  assert.equal((await submit([{ ...item, notes: "altered" }])).ok, false);
  assert.equal((await proposeWalk(db, { ...scope, userId: randomUUID() }, [item])).ok, false);
  assert.equal((await submit([{ ...linked, id: randomUUID() }])).ok, false);
  await review(db, scope, item.id, "approved");
  assert.deepEqual(await submit(rows), result);
  assert.equal((await submit([{ ...item, id: randomUUID(), spot: "bin 1", name: "aaa   batteries" }])).ok, false);

  // Force a primary key collision outside the visible organization after validation.
  const conflict = { ...item, id: randomUUID(), name: "Tape" };
  await db.insert(schema.inventoryEntries).values({
    ...conflict, category: "Tools", orgId: otherOrg, buildingId: foreign, proposedBy: randomUUID(),
  });
  assert.equal((await submit([{ ...next, id: randomUUID() }, conflict])).ok, false);
  assert.equal(await count(), 2);
  assert.ok((await submit([item, { ...item, id: randomUUID(), buildingId: otherSite }])).ok);
  assert.equal(await count(), 3);
});
