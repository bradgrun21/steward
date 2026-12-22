import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { stockSummary, countLabel, cleanInventoryUnit } from "./inventory";

test("inventory details respect stock, usage, photo and access boundaries", async t => {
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
  const { saveInventory, archiveItem, setScannedCount, setStorageCounts, listItems, storageList, storageContents } = await import("./inventory-data");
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
    assert.equal((await saveInventory(db, { ...staff, orgId: foreignOrg }, item, image(1))).ok, false);
    const badLinks = ["javascript:alert(1)", "file:///tmp/local", "https://user:pw@example.net/", "//example.org",
      "https://example.org/a b", "https://example.org\\share", "https://example.org/" + "a".repeat(2050)];
    for (const invalid of [
      ...badLinks.map(link => ({ purchaseUrls: [link] })), { purchaseUrls: Array(9).fill("https://example.org") },
      { quantity: -1 }, { quantity: 1.5 }, { quantity: 1_000_000 }, { unit: "x".repeat(25) }, { unit: "6" },
      { storageId: pendingPlace }, { storageId: closet }, { buildingId: foreign },
      { usedIn: [office, office] }, { usedIn: [foreign] }, { usedIn: [randomUUID()] },
      { extraStock: [{ ...primary, spot: " bin   a " }] }, { extraStock: [extra, extra] },
      { extraStock: [{ ...extra, storageId: cabinet }] }, { extraStock: [{ ...extra, quantity: -1 }] },
      { extraStock: [{ ...extra, buildingId: foreign, storageId: null }] },
    ]) assert.equal((await saveInventory(db, manager, { ...item, ...invalid }, image(1))).ok, false);
    assert.equal((await saveInventory(db, manager, item, image(1), true)).ok, false);
    assert.equal((await saveInventory(db, manager, item, new File(["invalid"], "bad.jpg", { type: "image/jpeg" }))).ok, false);
    assert.deepEqual(await stored(), []);
    assert.deepEqual(await all(), []);
  });

  const created = await saveInventory(db, staff, item, image(1));
  assert.ok(created.ok);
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
    assert.deepEqual(places.find(p => p.id === cabinet)?.contents, [
      { id: created.id, name: "AA batteries", revision: 0, restricted: false, unit: "packs",
        spots: [{ spot: "Bin A", quantity: 0, spotIndex: 0 }] },
    ]);
    assert.deepEqual(places.find(p => p.id === closet)?.contents, [
      { id: created.id, name: "AA batteries", revision: 0, restricted: false, unit: "packs",
        spots: [{ spot: "Shelf 1", quantity: 3, spotIndex: 1 }] },
    ]);
    assert.deepEqual(places.find(p => p.id === pendingPlace)?.contents, []);
    assert.equal((await saveInventory(db, manager, { ...item, ...extra, extraStock: [], name: " aa  BATTERIES " })).ok, false);
    assert.equal((await saveInventory(db, manager, { ...item, spot: "Bin B" })).ok, false);
  });

  await t.test("storage groups shelves by item ID and excludes mismatched buildings", async () => {
    const saved = await current();
    const secondId = randomUUID();
    const places = storageContents(await storageList(db, staff), [
      { ...saved, extraStock: [
        extra, { ...primary, spot: "Bin B", quantity: 2 },
        { ...primary, buildingId: south, spot: "Wrong building", quantity: 8 },
      ] },
      { ...saved, id: secondId, spot: "Cabinet", quantity: null, extraStock: [] },
    ]);
    assert.deepEqual(places.find(p => p.id === cabinet)?.contents, [
      { id: created.id, name: "AA batteries", revision: 0, restricted: false, unit: "packs",
        spots: [{ spot: "Bin A", quantity: 0, spotIndex: 0 }, { spot: "Bin B", quantity: 2, spotIndex: 2 }] },
      { id: secondId, name: "AA batteries", revision: 0, restricted: false, unit: "packs",
        spots: [{ spot: "", quantity: null, spotIndex: 0 }] },
    ]);
  });

  await t.test("restricted views cannot remove stock or usage hidden in another building", async () => {
    const [visible] = await listItems(db, limited);
    assert.equal(visible.restricted, true);
    assert.equal(storageContents(await storageList(db, limited), [visible]).find(p => p.id === cabinet)?.contents[0].restricted, true);
    assert.deepEqual(visible.usedIn, [office]);
    assert.deepEqual(visible.extraStock, []);
    assert.equal(stockSummary(visible), "0 packs");
    const overwrite = { ...visible, replaces: visible.id, quantity: 6 };
    assert.equal((await saveInventory(db, limited, overwrite)).ok, false);
    assert.equal(await archiveItem(db, limited, created.id), false);
    assert.equal((await current()).quantity, 0);
  });

  await t.test("one count wins a race, stale suggestions cannot undo it and shared photos stay intact", async () => {
    const change = { id: randomUUID() };
    const [original] = await db.select().from(schema.inventoryEntries);
    await db.insert(schema.inventoryEntries).values({ ...original, ...change, replaces: created.id, state: "pending",
      proposedBy: staff.userId, quantity: 12 });
    const results = await Promise.all([5, 9].map(quantity => saveInventory(db, staff, { ...edit, quantity })));
    assert.equal(results.filter(r => r.ok).length, 1);
    assert.ok(results.some(r => r.ok && r.id === created.id));
    const winner = await current();
    assert.equal(winner.revision, 1);
    assert.equal(winner.quantity, results[0].ok ? 5 : 9);
    assert.equal((await saveInventory(db, manager, edit, image(2))).ok, false);
    assert.equal((await saveInventory(db, staff, edit)).ok, false);
    assert.equal((await saveInventory(db, staff, { ...edit, replaces: change.id })).ok, false);
    assert.equal((await all()).find(r => r.id === change.id)?.state, "pending");
    assert.equal((await current()).quantity, winner.quantity);
    assert.equal((await stored()).length, 1);

    const updated = { ...edit, revision: 1, quantity: null, unit: "boxes", usedIn: [office], extraStock: [], purchaseUrls: [] };
    assert.ok((await saveInventory(db, manager, updated, image(2))).ok);
    assert.equal((await readInventoryPhoto(db, manager, created.id))?.data.at(-1), 2);
    assert.equal((await readInventoryPhoto(db, manager, change.id))?.data.at(-1), 1);
    assert.equal((await stored()).length, 2);
    assert.ok((await saveInventory(db, manager, { ...updated, revision: 2 }, undefined, true)).ok);
    const cleared = await current();
    assert.equal(cleared.hasPhoto, false);
    assert.equal(cleared.quantity, null);
    assert.equal(cleared.unit, "boxes");
    assert.deepEqual(cleared.extraStock, []);
    assert.deepEqual(cleared.purchaseUrls, []);
    assert.deepEqual(cleared.usedIn, [office]);
    assert.equal((await stored()).length, 1);
    assert.equal((await readInventoryPhoto(db, manager, change.id))?.data.at(-1), 1);
    assert.equal(await archiveItem(db, staff, change.id), false);
    assert.ok(await archiveItem(db, manager, change.id));
  });

  await t.test("a failed write to an additional spot rolls back the edit and removes the new photo", async () => {
    const before = await current(), files = await stored();
    await client.exec("ALTER TABLE inventory_stock ADD CONSTRAINT test_stock_failure CHECK (spot <> 'Simulate failure')");
    const invalid = { ...edit, revision: before.revision, extraStock: [{ ...extra, spot: "Simulate failure" }] };
    await assert.rejects(saveInventory(db, manager, invalid, image(3)));
    assert.deepEqual(await current(), before);
    assert.deepEqual(await stored(), files);
  });

  await t.test("staff can save an updated item with all of its links and spots in place", async () => {
    const change = await saveInventory(db, staff, { ...edit, revision: (await current()).revision }, image(4));
    assert.ok(change.ok);
    assert.equal(change.id, created.id);
    const published = await all();
    assert.equal(published.length, 1);
    assert.equal(published[0].state, "approved");
    assert.deepEqual(published[0].purchaseUrls, item.purchaseUrls);
    assert.deepEqual(published[0].extraStock, [extra]);
    assert.deepEqual(new Set(published[0].usedIn), new Set(item.usedIn));
    assert.equal((await readInventoryPhoto(db, staff, change.id))?.data.at(-1), 4);
  });

  await t.test("a rescan changes only the selected count and rejects stale, invalid and restricted updates", async () => {
    const before = await current();
    const request = { itemId: created.id, revision: before.revision, spotIndex: 1, quantity: 0, unit: "packs" };
    for (const change of [{ unit: "boxes" }, { unit: "6" }, { quantity: -1 }, { quantity: 0.2 }, { quantity: 1000000 },
      { spotIndex: 2 }, { itemId: randomUUID() }]) {
      assert.equal((await setScannedCount(db, staff, { ...request, ...change })).ok, false);
    }
    assert.equal((await setScannedCount(db, limited, request)).ok, false);
    assert.equal((await setScannedCount(db, { ...staff, orgId: foreignOrg }, request)).ok, false);
    assert.deepEqual(await current(), before);
    assert.ok((await setScannedCount(db, staff, request)).ok);
    assert.equal((await setScannedCount(db, staff, { ...request, quantity: 8 })).ok, false);
    assert.deepEqual(await current(), { ...before, revision: before.revision + 1, extraStock: [{ ...extra, quantity: 0 }] });
    assert.ok((await setScannedCount(db, staff, { ...request, revision: before.revision + 1, spotIndex: 0, quantity: 6 })).ok);
    assert.equal(stockSummary(await current()), "6 packs");
    assert.equal((await readInventoryPhoto(db, staff, created.id))?.data.at(-1), 4);
  });

  await t.test("one cupboard save updates several products and shelves without touching other locations", async () => {
    const second = await saveInventory(db, staff, { ...item, ...extra, name: "AAA batteries",
      extraStock: [{ ...primary, quantity: 10 }, { ...primary, spot: "Bin B", quantity: 18 }] });
    assert.ok(second.ok);
    const before = await current();
    const other = async () => (await all()).find(i => i.id === second.id)!;
    const previous = await other();
    const change = { itemId: created.id, spotIndex: 0, quantity: 4, revision: before.revision };
    const binA = { itemId: second.id, spotIndex: 1, quantity: 0, revision: previous.revision };
    const binB = { ...binA, spotIndex: 2, quantity: null };
    const batch = [binB, change, binA];
    assert.deepEqual(await setStorageCounts(db, staff, cabinet, batch), { ok: true });
    assert.deepEqual(await current(), { ...before, quantity: 4, revision: before.revision + 1 });
    assert.deepEqual(await other(), { ...previous, revision: previous.revision + 1,
      extraStock: [{ ...primary, quantity: 0 }, { ...primary, spot: "Bin B", quantity: null }] });
    assert.equal((await readInventoryPhoto(db, staff, created.id))?.data.at(-1), 4);
    const again = { ...change, quantity: 999999, revision: before.revision + 1 };
    assert.equal((await setStorageCounts(db, staff, cabinet, [again, binA])).ok, false);
    assert.equal((await current()).quantity, 4);
    assert.ok((await setStorageCounts(db, staff, cabinet, [again])).ok);
    assert.equal((await current()).quantity, 999999);
    assert.ok((await setStorageCounts(db, staff, cabinet, [{ ...again, revision: again.revision + 1, quantity: null }])).ok);
    assert.equal((await current()).quantity, null);
  });

  await t.test("closet counts reject stale, invalid, duplicate, restricted and out-of-place changes atomically", async () => {
    const before = await current();
    const change = { itemId: before.id, spotIndex: 0, quantity: 8, revision: before.revision };
    for (const invalid of [{ revision: before.revision - 1 }, { spotIndex: 1 }, { spotIndex: 2 }, { spotIndex: -1 },
      { itemId: randomUUID() }, { quantity: -1 }, { quantity: 1000000 }, { quantity: 1.5 }, { quantity: "5" }, { quantity: undefined },
      { unit: "boxes" }]) {
      assert.equal((await setStorageCounts(db, staff, cabinet, [{ ...change, ...invalid }])).ok, false);
    }
    assert.equal((await setStorageCounts(db, staff, cabinet, [])).ok, false);
    assert.equal((await setStorageCounts(db, staff, cabinet, [change, change])).ok, false);
    assert.equal((await setStorageCounts(db, staff, closet, [change])).ok, false);
    assert.equal((await setStorageCounts(db, staff, pendingPlace, [change])).ok, false);
    assert.equal((await setStorageCounts(db, limited, cabinet, [change])).ok, false);
    assert.equal((await setStorageCounts(db, { ...staff, orgId: foreignOrg }, cabinet, [change])).ok, false);
    assert.deepEqual(await current(), before);
  });

  await t.test("a failed extra shelf write rolls back primary counts and revisions", async () => {
    const second = (await all()).find(i => i.name === "AAA batteries")!;
    const before = await current();
    await client.exec("ALTER TABLE inventory_stock ADD CONSTRAINT count_failure CHECK (quantity <> 731)");
    await assert.rejects(setStorageCounts(db, staff, cabinet, [
      { itemId: before.id, revision: before.revision, spotIndex: 0, quantity: 9 },
      { itemId: second.id, revision: second.revision, spotIndex: 2, quantity: 731 },
    ]));
    await client.exec("ALTER TABLE inventory_stock DROP CONSTRAINT count_failure");
    assert.deepEqual(await current(), before);
    assert.deepEqual((await all()).find(i => i.id === second.id), second);
  });

  await t.test("old drafts must be deliberately finished and retain stable links", async () => {
    const draftId = randomUUID(), replacement = randomUUID();
    const record = { ...primary, id: draftId, orgId, proposedBy: userId, name: "Gloves", category: "Cleaning",
      state: "pending" as const, unit: "6", quantity: 6 };
    await db.insert(schema.inventoryEntries).values(record);
    const oldDraft = (await all()).find(i => i.id === draftId)!;
    assert.equal(oldDraft.state, "pending");
    assert.equal((await setStorageCounts(db, staff, cabinet, [
      { itemId: draftId, revision: 0, spotIndex: 0, quantity: 8 },
    ])).ok, false);
    assert.equal(oldDraft.unit, "");
    assert.equal(stockSummary(oldDraft), "6");
    const correction = { ...oldDraft, replaces: draftId, unit: "boxes" };
    assert.deepEqual(await saveInventory(db, staff, correction), { ok: true, id: draftId });
    await db.insert(schema.inventoryEntries).values({ ...record, revision: 1, id: replacement, replaces: draftId });
    assert.deepEqual(await saveInventory(db, staff, { ...correction, replaces: replacement, revision: 1, quantity: 8 }),
      { ok: true, id: draftId });
    assert.equal((await all()).some(i => i.id === replacement), false);
    const saved = (await all()).find(i => i.id === draftId)!;
    assert.equal(saved.state, "approved");
    assert.equal(stockSummary(saved), "8 boxes");
  });

  await t.test("overlapping inventory cannot be saved twice, including when finishing an old draft", async () => {
    const proposal = { ...item, name: "Tape" };
    const first = await saveInventory(db, staff, proposal);
    assert.ok(first.ok);
    assert.equal((await saveInventory(db, staff, proposal)).ok, false);
    assert.equal((await saveInventory(db, staff, { ...proposal, spot: "Bin B" })).ok, false);
    const legacy = randomUUID();
    await db.insert(schema.inventoryEntries).values({
      ...extra, id: legacy, orgId, proposedBy: staff.userId, name: "tape", category: "Tools", state: "pending",
    });
    assert.equal((await saveInventory(db, staff, { ...proposal, ...extra, extraStock: [], replaces: legacy })).ok, false);
    assert.equal((await all()).find(r => r.id === legacy)?.state, "pending");
    assert.ok(await archiveItem(db, manager, legacy));
  });
});

test("counts never repeat a numeric unit as a second quantity", () => {
  assert.equal(countLabel(6, "6"), "6");
  assert.equal(countLabel(6, " boxes "), "6 boxes");
  assert.equal(countLabel(null, "boxes"), "Not counted");
  assert.equal(cleanInventoryUnit("  6.5 "), "");
  assert.equal(cleanInventoryUnit(" 12-packs "), "12-packs");
});
