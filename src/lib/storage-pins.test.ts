import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { decidePlace, storageList, suggestPlace, verifiedInventory } from "./inventory-data";
import { saveStoragePin, storageMapData, storagePins } from "./storage-pins";

function pick(map: string, x = "0", y = "1") {
  const fd = new FormData();
  fd.set("pinMapId", map);
  fd.set("pinX", x);
  fd.set("pinY", y);
  return fd;
}

test("only approved storage can be pinned to eligible plans and found with Map access", async () => {
  const client = new PGlite();
  try {
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    const orgId = randomUUID(), outside = randomUUID(), userId = randomUUID();
    const north = randomUUID(), room = randomUUID(), south = randomUUID(), west = randomUUID();
    const plan = randomUUID(), site = randomUUID(), otherBuilding = randomUUID(), otherOrg = randomUUID();
    await db.insert(schema.organizations).values([
      { id: orgId, name: "Pilot", slug: "pilot" }, { id: outside, name: "Other", slug: "other" },
    ]);
    const buildings = [{ id: north, name: "North", campus: "Mission" }, { id: south, name: "South", campus: "Mission" }];
    await db.insert(schema.locations).values([
      { id: room, name: "Office", parentId: north, orgId }, { id: west, name: "West", orgId },
      ...buildings.map(({ id, name }) => ({ id, name, orgId })),
    ]);
    await db.insert(schema.siteMaps).values([
      { orgId, id: plan, name: "North plan", image: "N.jpg", locationId: north },
      { orgId, id: site, name: "Shared site", image: "All.jpg" },
      { orgId, id: otherBuilding, name: "South plan", image: "S.jpg", locationId: south },
      { orgId, name: "West plan", image: "W.jpg", locationId: west },
      { orgId: outside, id: otherOrg, name: "Foreign", image: "no.jpg" },
    ]);
    const admin = (await verifiedInventory(db, { orgId, userId, buildings, reviewer: true }))!;
    const staff = { ...admin, reviewer: false };
    const limited = { ...admin, buildings: buildings.slice(1) };
    assert.ok(await suggestPlace(db, staff, room, "Cabinet"));
    const [cabinet] = await storageList(db, admin);
    const save = (fd: FormData) => saveStoragePin(db, admin, [], cabinet.id, fd);
    const read = () => storagePins(db, admin, []);
    assert.equal(await save(pick(plan)), false);
    assert.ok(await decidePlace(db, admin, cabinet.id, "approve"));
    assert.equal(await saveStoragePin(db, staff, [], cabinet.id, pick(plan)), false);
    assert.equal(await saveStoragePin(db, limited, [], cabinet.id, pick(site)), false);
    assert.equal(await saveStoragePin(db, admin, ["map"], cabinet.id, pick(plan)), false);
    assert.equal(await save(pick(otherOrg)), false);
    assert.equal(await save(pick(otherBuilding)), false);
    assert.equal(await save(pick(randomUUID())), false);
    assert.ok(await save(pick(plan)));
    assert.deepEqual(await storagePins(db, limited, []), []);
    assert.deepEqual(await storagePins(db, staff, ["map"]), []);
    assert.equal(await storageMapData(db, admin, ["map"]), null);
    assert.equal((await storageMapData(db, admin, []))?.plans.length, 3);
    assert.deepEqual((await storageMapData(db, staff, []))?.plans, []);
    assert.deepEqual((await storageMapData(db, staff, []))?.pins[cabinet.id], { pinMapId: plan, pinX: 0, pinY: 1 });
    for (const invalid of ["", " ", "-0.1", "2", "NaN"]) assert.equal(await save(pick(plan, invalid)), false);
    assert.equal(await save(new FormData()), false);
    assert.equal((await read())[0].label, "Office · Cabinet");
    await db.update(schema.siteMaps).set({ locationId: south }).where(eq(schema.siteMaps.id, plan));
    assert.deepEqual(await read(), []);
    assert.ok(await save(pick(site, "0.5", "0.7")));
    assert.equal((await read())[0].pinX, 0.5);
    assert.ok(await save(pick("", "", "")));
    assert.deepEqual(await read(), []);
    assert.ok(await suggestPlace(db, admin, south, "Hallway"));
    const hall = (await storageList(db, admin)).find(p => p.locationId === south)!;
    assert.ok(await decidePlace(db, admin, hall.id, "approve"));
    assert.ok(await saveStoragePin(db, admin, [], hall.id, pick(otherBuilding)));
    assert.equal((await read())[0].label, "Hallway");
    await db.delete(schema.siteMaps).where(eq(schema.siteMaps.id, otherBuilding));
    assert.deepEqual(await read(), []);
    assert.equal((await storageList(db, admin)).length, 2);
  } finally { await client.close(); }
});
