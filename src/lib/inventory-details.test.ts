import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { stockSummary } from "./inventory";

test("inventory details respect stock, usage, photo and review boundaries", async t => {
  // Load disk-backed helpers only after isolating the upload directory.
  const dir = await mkdtemp(join(tmpdir(), "steward-inventory-details-"));
  const prior = process.env.DATA_DIR;
  process.env.DATA_DIR = dir;
  t.after(async () => {
    if (prior === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prior;
    await rm(dir, { recursive: true, force: true });
  });
  const { schema, DATA_DIR } = await import("@/db");
  assert.equal(DATA_DIR, dir);
  const { saveInventory, review, listItems, storageList, storageContents } = await import("./inventory-data");
  const { readInventoryPhoto } = await import("./inventory-photo");
  const { storedFiles } = await import("./uploads");
  const client = new PGlite();
  t.after(() => client.close());
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const orgId = randomUUID(), foreignOrg = randomUUID();
  const north = randomUUID(), south = randomUUID(), foreign = randomUUID();
  const office = randomUUID(), auditorium = randomUUID(), cabinet = randomUUID(), closet = randomUUID();
  const pendingPlace = randomUUID(), userId = randomUUID();
  const buildings = [north, south].map(id => ({ id, campus: "Mission", name: id }));
  const manager = { orgId, userId, buildings, reviewer: true };
  const staff = { ...manager, userId: randomUUID(), reviewer: false };
  const limited = { ...manager, buildings: buildings.slice(0, 1) };
  await db.insert(schema.organizations).values([
    { id: orgId, name: "Test", slug: "test" }, { id: foreignOrg, name: "Other", slug: "other" },
  ]);
  await db.insert(schema.locations).values([
    { id: north, orgId, name: "North" }, { id: south, orgId, name: "South" },
    { id: office, orgId, name: "Office", parentId: north }, { id: auditorium, orgId, name: "Auditorium", parentId: south },
    { id: foreign, orgId: foreignOrg, name: "Other" },
  ]);
  await db.insert(schema.storagePlaces).values([
    { id: cabinet, orgId, locationId: office, name: "Cabinet", normalized: "cabinet", reviewedBy: userId, proposedBy: userId },
    { id: closet, orgId, locationId: south, name: "Closet", normalized: "closet", reviewedBy: userId, proposedBy: userId },
    { id: pendingPlace, orgId, locationId: office, name: "Rack", normalized: "rack", proposedBy: userId },
  ]);
  const primary = { buildingId: north, storageId: cabinet, spot: "Bin A", quantity: 0 };
  const extra = { buildingId: south, storageId: closet, spot: "Shelf 1", quantity: 3 };
  const item = { ...primary, name: "AA batteries", category: "Batteries", unit: "packs", notes: "For microphones",
    replaces: null, extraStock: [extra], usedIn: [office, auditorium],
    purchaseUrls: ["https://example.org/products/aa?pack=8", "https://example.net/sku/122"] };
  const image = (marker: number) => new File([new Uint8Array([255, 216, 255, marker])], "scan.jpg", { type: "image/jpeg" });
  const stored = () => storedFiles(orgId);
  const all = () => listItems(db, manager);

  await t.test("rejects unauthorized edits, invalid purchase links, duplicate spots and out-of-scope rooms", async () => {
    assert.equal((await saveInventory(db, staff, item, true, image(1))).ok, false);
    const badLinks = ["javascript:alert(1)", "file:///tmp/local", "https://user:pw@example.net/", "//example.org",
      "https://example.org/a b", "https://example.org\\share", "https://example.org/" + "a".repeat(2050)];
    for (const invalid of [
      ...badLinks.map(link => ({ purchaseUrls: [link] })), { purchaseUrls: Array(9).fill("https://example.org") },
      { quantity: -1 }, { quantity: 1.5 }, { quantity: 1_000_000 }, { unit: "x".repeat(25) },
      { storageId: pendingPlace }, { storageId: closet }, { buildingId: foreign },
      { usedIn: [office, office] }, { usedIn: [foreign] }, { usedIn: [randomUUID()] },
      { extraStock: [{ ...primary, spot: " bin   a " }] }, { extraStock: [extra, extra] },
      { extraStock: [{ ...extra, storageId: cabinet }] }, { extraStock: [{ ...extra, quantity: -1 }] },
      { extraStock: [{ ...extra, buildingId: foreign, storageId: null }] },
    ]) assert.equal((await saveInventory(db, manager, { ...item, ...invalid }, true, image(1))).ok, false);
    assert.equal((await saveInventory(db, manager, item, true, image(1), true)).ok, false);
    assert.equal((await saveInventory(db, manager, item, true, new File(["invalid"], "bad.jpg", { type: "image/jpeg" }))).ok, false);
    assert.deepEqual(await stored(), []);
    assert.deepEqual(await all(), []);
  });

  const created = await saveInventory(db, manager, item, true, image(1));
  assert.ok(created.ok && !created.pending);
  const edit = { ...item, replaces: created.id, revision: 0 };
  const current = async () => {
    const record = (await all()).find(r => r.id === created.id);
    assert.ok(record);
    return record;
  };

  await t.test("counts each spot once, including zero, and keeps room usage separate", async () => {
    const saved = await current();
    assert.equal(saved.state, "approved");
    assert.equal(saved.quantity, 0);
    assert.equal(saved.unit, "packs");
    assert.equal(saved.hasPhoto, true);
    assert.equal("photo" in saved, false);
    assert.deepEqual(saved.purchaseUrls, item.purchaseUrls);
    assert.deepEqual(saved.extraStock, [extra]);
    assert.deepEqual(new Set(saved.usedIn), new Set([office, auditorium]));
    assert.equal(stockSummary(saved), "3 packs");
    assert.equal(stockSummary({ ...saved, quantity: null }), "3 packs counted");
    assert.equal(stockSummary({ ...saved, quantity: null, extraStock: [] }), "Not counted");
    const places = storageContents(await storageList(db, staff), await listItems(db, staff));
    assert.deepEqual(places.find(p => p.id === cabinet)?.contents, ["AA batteries · Bin A · 0 packs"]);
    assert.deepEqual(places.find(p => p.id === closet)?.contents, ["AA batteries · Shelf 1 · 3 packs"]);
    assert.deepEqual(places.find(p => p.id === pendingPlace)?.contents, []);
    assert.equal((await saveInventory(db, manager, { ...item, ...extra, extraStock: [], name: " aa  BATTERIES " }, true)).ok, false);
    assert.equal((await saveInventory(db, manager, { ...item, spot: "Bin B" }, true)).ok, false);
  });

  await t.test("restricted views cannot remove stock or usage hidden in another building", async () => {
    const [visible] = await listItems(db, limited);
    assert.equal(visible.restricted, true);
    assert.deepEqual(visible.usedIn, [office]);
    assert.deepEqual(visible.extraStock, []);
    assert.equal(stockSummary(visible), "0 packs");
    const overwrite = { ...visible, replaces: visible.id, quantity: 6 };
    assert.equal((await saveInventory(db, limited, overwrite, true)).ok, false);
    assert.equal((await saveInventory(db, limited, overwrite, false)).ok, false);
    assert.equal(await review(db, limited, created.id, "archived"), false);
    assert.equal((await current()).quantity, 0);
  });

  await t.test("one count wins a race, stale suggestions cannot undo it and shared photos stay intact", async () => {
    const change = await saveInventory(db, staff, { ...edit, quantity: 12 }, false);
    assert.ok(change.ok && change.pending);
    assert.equal(await review(db, staff, change.id, "approved"), false);
    assert.equal(await review(db, limited, change.id, "approved"), false);
    const results = await Promise.all([5, 9].map(quantity => saveInventory(db, manager, { ...edit, quantity }, true)));
    assert.equal(results.filter(r => r.ok).length, 1);
    assert.ok(results.some(r => r.ok && r.id === created.id && !r.pending));
    const winner = await current();
    assert.equal(winner.revision, 1);
    assert.equal(winner.quantity, results[0].ok ? 5 : 9);
    assert.equal((await saveInventory(db, manager, edit, true, image(2))).ok, false);
    assert.equal((await saveInventory(db, staff, edit, false)).ok, false);
    assert.equal(await review(db, manager, change.id, "approved"), false);
    assert.equal((await all()).find(r => r.id === change.id)?.state, "pending");
    assert.equal((await current()).quantity, winner.quantity);
    assert.equal((await stored()).length, 1);

    const updated = { ...edit, revision: 1, quantity: null, unit: "boxes", usedIn: [office], extraStock: [], purchaseUrls: [] };
    assert.ok((await saveInventory(db, manager, updated, true, image(2))).ok);
    assert.equal((await readInventoryPhoto(db, manager, created.id))?.data.at(-1), 2);
    assert.equal((await readInventoryPhoto(db, manager, change.id))?.data.at(-1), 1);
    assert.equal((await stored()).length, 2);
    assert.ok((await saveInventory(db, manager, { ...updated, revision: 2 }, true, undefined, true)).ok);
    const cleared = await current();
    assert.equal(cleared.hasPhoto, false);
    assert.equal(cleared.quantity, null);
    assert.equal(cleared.unit, "boxes");
    assert.deepEqual(cleared.extraStock, []);
    assert.deepEqual(cleared.purchaseUrls, []);
    assert.deepEqual(cleared.usedIn, [office]);
    assert.equal((await stored()).length, 1);
    assert.equal((await readInventoryPhoto(db, manager, change.id))?.data.at(-1), 1);
    assert.ok(await review(db, manager, change.id, "rejected"));
  });

  await t.test("a failed write to an additional spot rolls back the edit and removes the new photo", async () => {
    const before = await current(), files = await stored();
    await client.exec("ALTER TABLE inventory_stock ADD CONSTRAINT test_stock_failure CHECK (spot <> 'Simulate failure')");
    const invalid = { ...edit, revision: before.revision, extraStock: [{ ...extra, spot: "Simulate failure" }] };
    await assert.rejects(saveInventory(db, manager, invalid, true, image(3)));
    assert.deepEqual(await current(), before);
    assert.deepEqual(await stored(), files);
  });

  await t.test("approval publishes a current staff revision with its complete set of links and spots", async () => {
    const change = await saveInventory(db, staff, { ...edit, revision: (await current()).revision }, false, image(4));
    assert.ok(change.ok && change.pending);
    assert.equal((await current()).hasPhoto, false);
    assert.ok(await review(db, manager, change.id, "approved"));
    assert.equal(await review(db, manager, change.id, "approved"), false);
    const published = await all();
    assert.equal(published.length, 1);
    assert.equal(published[0].state, "approved");
    assert.deepEqual(published[0].purchaseUrls, item.purchaseUrls);
    assert.deepEqual(published[0].extraStock, [extra]);
    assert.deepEqual(new Set(published[0].usedIn), new Set(item.usedIn));
    assert.equal((await readInventoryPhoto(db, staff, change.id))?.data.at(-1), 4);
  });

  await t.test("two overlapping staff proposals cannot both be published at the same spot", async () => {
    const proposal = { ...item, name: "Tape" };
    const first = await saveInventory(db, staff, proposal, false);
    assert.ok(first.ok);
    assert.equal((await saveInventory(db, staff, proposal, false)).ok, false);
    assert.equal((await saveInventory(db, staff, { ...proposal, spot: "Bin B" }, false)).ok, false);
    assert.ok(await review(db, manager, first.id, "approved"));
    // A pending item from an older client also needs checking at approval.
    const legacy = randomUUID();
    await db.insert(schema.inventoryEntries).values({
      ...extra, id: legacy, orgId, proposedBy: staff.userId, name: "tape", category: "Tools", state: "pending",
    });
    assert.equal(await review(db, manager, legacy, "approved"), false);
    assert.equal((await all()).find(r => r.id === legacy)?.state, "pending");
    assert.ok(await review(db, manager, legacy, "rejected"));
  });
});
