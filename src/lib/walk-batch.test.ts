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

test("walkthroughs keep original evidence, validate every assignment and atomically create internal orders", async t => {
  const data = await mkdtemp(join(tmpdir(), "steward-walk-test-"));
  const original = process.env.DATA_DIR;
  process.env.DATA_DIR = data;
  t.after(async () => {
    if (original === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = original;
    await rm(data, { recursive: true, force: true });
  });
  const { schema, DATA_DIR } = await import("@/db");
  assert.equal(DATA_DIR, data);
  const { captureFinding, fillWalkDraft, submitWalkOrders } = await import("./walk-batch");
  const { storedFiles } = await import("./uploads");
  const { organizations, users, locations, siteMaps, walkthroughs, walkthroughItems, workOrders, workOrderEvents } = schema;
  const client = new PGlite();
  t.after(() => client.close());
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const orgId = randomUUID(), otherOrg = randomUUID(), owner = randomUUID(), creator = randomUUID();
  const foreign = randomUUID(), inactive = randomUUID(), site = randomUUID(), elsewhere = randomUUID();
  const room = randomUUID(), foreignRoom = randomUUID(), map = randomUUID(), wrongMap = randomUUID();
  const walkId = randomUUID(), otherWalk = randomUUID(), item = randomUUID(), next = randomUUID();
  await db.insert(organizations).values([
    { id: orgId, name: "Synthetic", slug: "test", requireApproval: true, autoDispatch: true },
    { id: otherOrg, name: "External", slug: "other" },
  ]);
  await db.insert(users).values([owner, creator, inactive, foreign].map(id => ({
    id, orgId: id === foreign ? otherOrg : orgId, name: id, email: id + "@example.com", passwordHash: "", active: id !== inactive,
  })));
  await db.insert(locations).values([
    { id: site, orgId, name: "North" }, { id: elsewhere, orgId, name: "South" },
    { id: room, orgId, name: "Lobby", parentId: site }, { id: foreignRoom, orgId: otherOrg, name: "Lobby" },
  ]);
  await db.insert(siteMaps).values([
    { id: map, orgId, locationId: site, name: "First floor", image: "north.png" },
    { id: wrongMap, orgId, locationId: elsewhere, name: "Other plan", image: "south.png" },
  ]);
  await db.insert(walkthroughs).values([
    { id: walkId, orgId, siteId: site, name: "Inspection", status: "finished" },
    { id: otherWalk, orgId, name: "Other walk" },
  ]);
  const scope = { org: { id: orgId, customTrades: ["Doors"] }, user: { id: creator, role: "staff" as const }, hidden: [] };
  const capture = (id: string, note: string, location = room) => {
    const fd = new FormData();
    fd.set("id", id);
    fd.set("note", note);
    fd.set("locationId", location);
    return fd;
  };
  const raw = "The lobby doors stick.";
  const first = capture(item, raw);
  assert.ok((await captureFinding(db, scope, walkId, capture(item, raw, elsewhere))).error);
  assert.ok((await captureFinding(db, scope, walkId, capture(item, ""))).error);
  assert.ok((await captureFinding(db, scope, walkId, first)).ok);
  assert.ok((await captureFinding(db, scope, walkId, first)).ok);
  assert.equal((await db.select().from(walkthroughs).where(eq(walkthroughs.id, walkId)))[0].status, "open");
  assert.ok((await captureFinding(db, scope, otherWalk, first)).error);
  const image = capture(next, "");
  image.append("photos", new File([new Uint8Array([255,216,255,0])], "test.jpg", { type: "image/jpeg" }));
  for (const result of await Promise.all([1, 2].map(() => captureFinding(db, scope, walkId, image)))) assert.ok(result.ok);
  const files = await storedFiles(orgId);
  assert.equal(files.length, 1);
  image.set("id", randomUUID());
  image.append("photos", new File(["invalid"], "test.jpg"));
  assert.ok((await captureFinding(db, scope, walkId, image)).error);
  assert.deepEqual(await storedFiles(orgId), files);
  assert.equal((await db.select().from(walkthroughItems)).length, 2);

  const draft = { id: item, title: "Adjust doors", draftFlags: ["Check the room."], category: "Doors", note: "Adjust sticking lobby doors.",
    locationId: room, assignedToId: owner, priority: "high", dueDate: "2026-12-26" };
  assert.ok((await fillWalkDraft(db, { ...scope, user: { ...scope.user, id: owner } }, walkId, draft)).error);
  assert.ok((await fillWalkDraft(db, scope, walkId, draft)).ok);
  assert.ok((await fillWalkDraft(db, scope, walkId, { ...draft, title: "Late AI" })).error);
  const [record] = await db.select().from(walkthroughItems).where(eq(walkthroughItems.id, item));
  assert.equal(record.title, draft.title);
  assert.deepEqual(record.draftFlags, draft.draftFlags);
  assert.equal(record.note, draft.note + "\n\nField note: " + raw);

  const a = { ...draft, note: record.note, pinMapId: map, pinX: 0, pinY: 1 };
  const b = { ...draft, id: next, priority: "normal", title: "Replace bulb", note: "Over desk", category: "Electrical" };
  const submit = (rows: unknown) => submitWalkOrders(db, scope, walkId, rows);
  for (const invalid of [
    { id: item }, { id: randomUUID() }, { title: "" }, { dueDate: "2027-02-29" },
    { locationId: foreignRoom }, { locationId: elsewhere }, { assignedToId: inactive },
    { assignedToId: null }, { assignedToId: foreign }, { category: "Unknown" }, { priority: "ASAP" },
    { pinMapId: map }, { pinMapId: wrongMap, pinX: 1, pinY: 1 }, { pinMapId: map, pinX: -1, pinY: 0 },
  ]) assert.ok((await submit([a, { ...b, ...invalid }])).error);
  for (const hidden of [["map"], ["work-orders"], ["walkthroughs"]]) {
    assert.ok((await submitWalkOrders(db, { ...scope, hidden }, walkId, [a])).error);
  }
  assert.ok((await submitWalkOrders(db, scope, otherWalk, [a, b])).error);
  assert.ok((await submitWalkOrders(db, { ...scope, home: {} }, walkId, [a])).error);
  assert.ok((await submitWalkOrders(db, { ...scope, user: { ...scope.user, id: foreign } }, walkId, [a])).error);
  assert.ok((await captureFinding(db, scope, walkId, first)).ok);
  assert.equal((await db.select().from(workOrders)).length, 0);

  // Force a failed link after order inserts. There must be no partial orders, events or number gaps.
  await client.exec("ALTER TABLE walkthrough_items ADD CONSTRAINT test_failure CHECK (action IS NULL)");
  await assert.rejects(submit([b, a]));
  await client.exec("ALTER TABLE walkthrough_items DROP CONSTRAINT test_failure");
  assert.equal((await db.select().from(workOrders)).length, 0);
  assert.equal((await db.select().from(workOrderEvents)).length, 0);
  const [one, two] = await Promise.all([submit([b, a]), submit([b, a])]);
  assert.ok(one.ok);
  assert.deepEqual(one, two);
  assert.deepEqual(one.orders.map(r => [r.itemId, r.number]), [[next, 1], [item, 2]]);
  const saved = await db.select().from(workOrders).orderBy(workOrders.number);
  assert.equal(saved.length, 2);
  assert.deepEqual(saved[0].photos, files);
  assert.equal(saved[0].title, b.title);
  assert.equal(saved[1].priority, a.priority);
  assert.equal(saved[1].description, record.note + "\n\nFrom walkthrough: Inspection");
  assert.equal(saved[1].pinMapId, map);
  assert.equal(saved[1].pinX, 0);
  assert.equal(saved[1].pinY, 1);
  assert.equal(saved[1].dueDate, a.dueDate);
  assert.ok(saved.every(wo => wo.assignedToId === owner && wo.createdById === creator && wo.source === "staff" &&
    wo.approvalStatus === "pending" && !wo.vendorId && !wo.dispatchedAt && wo.locationId === room));
  const events = await db.select().from(workOrderEvents);
  assert.equal(events.length, 2);
  assert.ok(events.every(e => e.type === "created" && e.userId === creator && e.orgId === orgId));
  assert.ok((await submit([{ ...a, assignedToId: creator }])).error);
  assert.ok((await fillWalkDraft(db, scope, walkId, b)).error);

  const extra = randomUUID();
  assert.ok((await captureFinding(db, scope, walkId, capture(extra, "A new issue"))).ok);
  const c = { ...b, id: extra };
  assert.ok((await submit([a, c])).error);
  await db.update(users).set({ role: "admin" }).where(eq(users.id, creator));
  const admin = { ...scope, user: { ...scope.user, role: "admin" as const } };
  assert.ok((await submitWalkOrders(db, admin, walkId, [c])).ok);
  const [last] = await db.select().from(workOrders).where(eq(workOrders.number, 3));
  assert.equal(last.approvalStatus, "approved");
  assert.equal(last.vendorId, null);
});
