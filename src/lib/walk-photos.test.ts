import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

test("supply walks attach only selected photos, protect reads and clean up failed submissions", async t => {
  const data = await mkdtemp(join(tmpdir(), "steward-supply-photos-"));
  const original = process.env.DATA_DIR;
  process.env.DATA_DIR = data;
  t.after(async () => {
    if (original === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = original;
    await rm(data, { recursive: true, force: true });
  });
  const { schema, DATA_DIR } = await import("@/db");
  assert.equal(DATA_DIR, data);
  const { saveWalk } = await import("./walk-submit");
  const { listItems } = await import("./inventory-data");
  const { readInventoryPhoto } = await import("./inventory-photo");
  const { storedFiles } = await import("./uploads");
  const client = new PGlite();
  t.after(() => client.close());
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, locations, inventoryEntries, inventoryStock } = schema;
  const orgId = randomUUID(), buildingId = randomUUID(), other = randomUUID(), foreign = randomUUID(), external = randomUUID();
  const buildings = [buildingId, other].map(id => ({ id, campus: "Test", name: id }));
  const scope = { orgId, buildings, reviewer: false, userId: randomUUID() };
  await db.insert(organizations).values([
    { id: orgId, name: "Test", slug: "test" }, { id: foreign, name: "Other", slug: "other" },
  ]);
  await db.insert(locations).values([
    ...buildings.map(({ id, name }) => ({ id, name, orgId })), { id: external, name: "Elsewhere", orgId: foreign },
  ]);
  const row = { id: randomUUID(), name: "AA batteries", category: "Batteries", spot: "Bin A",
    buildingId, notes: "", quantity: 4, unit: "packs", replaces: null };
  const second = { ...row, id: randomUUID(), name: "AAA batteries" };
  const submit = (input: unknown) => saveWalk(db, scope, input);
  function photo(size = 8, marker = 1) {
    const bytes = new Uint8Array(size);
    bytes.set([255, 216, 255, marker]);
    return new File([bytes], "../../not-a-storage-name.jpg", { type: "image/jpeg" });
  }
  function form(rows: unknown[] = [row, second], file = photo()) {
    const fd = new FormData();
    fd.set("rows", JSON.stringify(rows));
    fd.set("photo:" + row.id, file);
    return fd;
  }
  const duplicate = form();
  duplicate.append("photo:" + row.id, photo());
  const forged = form();
  forged.set("photo:" + second.id, randomUUID() + ".jpg");
  const malformed = form();
  malformed.set("rows", "{");
  const many = Array.from({ length: 23 }, (_, i) => ({ ...row, id: randomUUID(), name: "Item " + i }));
  const large = new FormData();
  large.set("rows", JSON.stringify(many));
  const max = photo(800_000);
  for (const item of many) large.set("photo:" + item.id, max);
  for (const input of [duplicate, forged, malformed, large, form([second]), form([row], photo(800_001)),
    form([row], new File(["invalid"], "fake.jpg", { type: "image/jpeg" })),
    [{ ...row, photo: randomUUID() + ".jpg" }], [{ ...row, purchaseUrls: ["https://example.com/"] }]]) {
    assert.equal((await submit(input)).ok, false);
  }
  assert.deepEqual(await storedFiles(orgId), []);
  assert.equal((await listItems(db, scope)).length, 0);

  const result = { ok: true, count: 2 };
  assert.deepEqual(await submit(form()), result);
  const files = await storedFiles(orgId);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[a-f0-9-]{36}\.jpg$/);
  const items = await listItems(db, scope);
  assert.equal(items.find(i => i.id === row.id)?.hasPhoto, true);
  assert.equal(items.find(i => i.id === second.id)?.hasPhoto, false);
  assert.ok(!JSON.stringify(items).includes(files[0]));
  assert.deepEqual(await submit(form()), result);
  assert.equal((await submit(form([row], photo(8, 2)))).ok, false);
  assert.equal((await submit([row])).ok, false);
  assert.deepEqual(await storedFiles(orgId), files);
  assert.equal((await readInventoryPhoto(db, scope, row.id))?.mime, "image/jpeg");
  assert.equal(await readInventoryPhoto(db, scope, files[0]), null);
  assert.equal(await readInventoryPhoto(db, null, row.id), null);
  assert.equal(await readInventoryPhoto(db, scope, second.id), null);
  assert.equal(await readInventoryPhoto(db, { ...scope, buildings: [buildings[1]] }, row.id), null);
  assert.equal(await readInventoryPhoto(db, { ...scope, orgId: foreign, buildings: [{ ...buildings[0], id: external }] }, row.id), null);

  // An additional spot in another building must also reject duplicate scans.
  await db.insert(inventoryStock).values({ orgId, itemId: row.id, buildingId: other, position: 0, spot: "Shelf A" });
  const scan = { ...row, id: randomUUID(), name: "aa   BATTERIES", buildingId: other, spot: "shelf a" };
  assert.equal((await submit([scan])).ok, false);
  assert.equal((await db.select().from(inventoryEntries).where(eq(inventoryEntries.id, row.id)))[0].state, "approved");
  assert.deepEqual(await submit(form()), result);
  assert.equal((await submit([scan])).ok, false);
  assert.ok(await readInventoryPhoto(db, scope, row.id));

  // A key collision rolls back both new rows and every new file, leaving the first upload intact.
  const blocked = { ...row, id: randomUUID(), name: "Cord" };
  await db.insert(inventoryEntries).values({ ...blocked, orgId: foreign, buildingId: external, proposedBy: randomUUID() });
  const extra = { ...row, id: randomUUID(), name: "Tape" };
  const collision = form([row, blocked, extra]);
  collision.set("photo:" + blocked.id, photo());
  collision.set("photo:" + extra.id, photo());
  assert.equal((await submit(collision)).ok, false);
  assert.deepEqual(await storedFiles(orgId), files);
  assert.equal((await listItems(db, scope)).length, 2);
  for (const state of ["rejected", "archived"] as const) {
    await db.update(inventoryEntries).set({ state }).where(eq(inventoryEntries.id, row.id));
    assert.equal(await readInventoryPhoto(db, scope, row.id), null);
  }
});
