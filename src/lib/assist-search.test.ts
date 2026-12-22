import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { listItems, storageContents, storageList } from "./inventory-data";
import { searchRecords } from "./assist-search";

test("Ask Steward finds approved storage and supplies in the correct room and keeps equipment scoped", async () => {
  const client = new PGlite();
  try {
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    const orgId = randomUUID(), userId = randomUUID(), root = randomUUID(), room = randomUUID();
    const projector = randomUUID(), remote = randomUUID(), other = randomUUID();
    const scope = { orgId, userId, reviewer: true, buildings: [{ id: root, name: "South", campus: "Mission" }] };
    await db.insert(schema.organizations).values({ id: orgId, name: "Demo", slug: "demo" });
    await db.insert(schema.users).values({ id: userId, name: "Test", orgId, email: "demo@example.com", passwordHash: "" });
    await db.insert(schema.locations).values([
      { id: root, orgId, name: "South" }, { id: room, orgId, parentId: root, name: "Auditorium" },
      { id: other, orgId, name: "Out of scope" },
    ]);
    await db.insert(schema.assets).values([
      { id: projector, orgId, locationId: room, name: "Projector", code: "DISPLAY" },
      { id: remote, orgId, locationId: room, name: "Remote", code: "REMOTE" },
    ]);
    const cabinet = randomUUID(), pending = randomUUID(), empty = randomUUID();
    const place = { orgId, proposedBy: userId, locationId: room, reviewedBy: userId };
    await db.insert(schema.storagePlaces).values([
      { ...place, id: cabinet, name: "Sound cabinet", normalized: "sound cabinet" },
      { ...place, id: pending, name: "Pending", normalized: "pending", reviewedBy: null },
      { ...place, id: empty, name: "AV rack", normalized: "av rack" },
      { ...place, locationId: other, name: "Hidden rack", normalized: "hidden rack" },
    ]);
    const aaId = randomUUID(), aaaId = randomUUID();
    const record = { orgId, proposedBy: userId, state: "approved" as const, reviewedBy: userId,
      buildingId: root, storageId: cabinet, category: "Batteries", spot: "Shelf 2" };
    await db.insert(schema.inventoryEntries).values([
      { ...record, id: aaId, name: "AA batteries" }, { ...record, id: aaaId, name: "AAA batteries" },
      { ...record, name: "AA batteries", storageId: pending },
      { ...record, name: "AA batteries", state: "pending", reviewedBy: null },
      { ...record, name: "Jumbo toilet tissue", category: "Cleaning", storageId: null, spot: "Hall" },
    ]);
    const directory = storageContents(await storageList(db, scope), await listItems(db, scope));
    assert.deepEqual(directory.find(p => p.id === cabinet)?.contents, [
      { id: aaId, name: "AA batteries", revision: 0, restricted: false, unit: "", spots: [{ spot: "Shelf 2", quantity: null, spotIndex: 0 }] },
      { id: aaaId, name: "AAA batteries", revision: 0, restricted: false, unit: "", spots: [{ spot: "Shelf 2", quantity: null, spotIndex: 0 }] },
    ]);
    assert.deepEqual(directory.find(p => p.id === pending)?.contents, []);
    assert.deepEqual(directory.find(p => p.id === empty)?.contents, []);
    const ask = (path: string, text = "") => searchRecords(db, null, scope, text, path);
    assert.deepEqual(await ask("", "Where are the AA batteries?"), [{
      title: "AA batteries", source: "Inventory", href: "/inventory?item=" + aaId, detail: "Mission · South · Auditorium · Sound cabinet · Shelf 2 · Not counted",
    }]);
    assert.deepEqual(await ask("", "rack"), [{
      title: "AV rack", source: "Storage location", detail: "Mission · South · Auditorium", href: "/inventory?storage=" + empty,
    }]);
    assert.equal((await ask("/locations/" + room)).length, 4);
    assert.equal((await ask("/locations/" + root)).length, 5);
    assert.equal((await ask("/locations/" + root, "TP"))[0]?.title, "Jumbo toilet tissue");
    assert.deepEqual(await ask("/locations/" + room, "TP"), []);
    assert.deepEqual(await ask("/locations/" + other), []);
    assert.deepEqual(await ask("/locations/invalid", "rack"), []);
    assert.deepEqual(await ask("/assets/" + projector), []);
    const equipment = await searchRecords(db, {orgId, buildingId: root}, scope, "", "/assets/" + projector);
    assert.deepEqual(equipment.map(r => r.title), ["Projector"]);
    assert.deepEqual(await searchRecords(db, null, null, "rack", ""), []);
    assert.deepEqual(await ask(""), []);
  } finally {
    await client.close();
  }
});
