import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { guideTargets, listGuides, proposeGuide, publishPreview, reviewGuide, unassignedEquipment } from "./guide-data";

test("guides stay in scope and publish only reviewed versions on the same target", async t => {
  const client = new PGlite();
  t.after(() => client.close());
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const orgId = randomUUID(), otherOrg = randomUUID(), building = randomUUID(), offsite = randomUUID();
  const room = randomUUID(), booth = randomUUID(), foreign = randomUUID(), unit = randomUUID(), unassigned = randomUUID();
  const buildings = [{ id: building, name: "Configured label", campus: "Mission" }];
  const staff = { orgId, userId: randomUUID(), reviewer: false, buildings };
  const peer = { ...staff, userId: randomUUID() };
  const approver = { ...staff, userId: randomUUID(), reviewer: true };
  const elsewhere = { ...approver, buildings: [{ ...buildings[0], id: offsite }] };
  const foreignAdmin = { ...approver, orgId: otherOrg, buildings: [{ ...buildings[0], id: foreign }] };

  await db.insert(schema.organizations).values([
    { id: orgId, name: "Team", slug: "team" }, { id: otherOrg, name: "Other", slug: "other" },
  ]);
  await db.insert(schema.users).values([staff, peer, approver].map(({ userId }, i) => ({
    id: userId, name: ["Staff", "Peer", "Reviewer"][i], orgId, email: i + "@example.org", passwordHash: "test",
  })));
  await db.insert(schema.locations).values([
    { id: building, name: "North", orgId }, { id: offsite, name: "Offsite", orgId },
    { id: room, name: "Auditorium", orgId, parentId: building },
    { id: booth, name: "Booth", orgId, parentId: room },
    { id: foreign, name: "Foreign", orgId: otherOrg },
    { name: "Wrong organization", orgId: otherOrg, parentId: building },
    { name: "Orphan", orgId, parentId: foreign },
  ]);
  await db.insert(schema.assets).values([
    { id: unit, name: "Projector", code: "ABC", orgId, locationId: booth },
    { id: unassigned, name: "Unknown", code: "DEF", orgId },
    { name: "Wrong organization", code: "GHI", orgId: otherOrg, locationId: room },
    { name: "Retired", code: "JKL", orgId, locationId: room, status: "retired" },
  ]);
  const targets = await guideTargets(db, staff);
  assert.deepEqual(targets.map(t => t.id), [building, room, booth, unit]);
  const asset = targets[3];
  assert.equal(asset.context, "Mission · North · Auditorium · Booth · ABC");
  assert.equal(asset.locationId, booth);
  assert.equal(asset.buildingId, building);
  const draft = { kind: "troubleshooting", title: "No picture", when: "Blank screen",
    steps: ["Read the input name."], success: "The picture returns.", stop: "If unclear, call AV." };
  for (const id of [offsite, foreign, randomUUID()]) {
    assert.equal(await proposeGuide(db, staff, { type: "location", id }, draft, null), false);
  }
  assert.equal(await proposeGuide(db, staff, { type: "asset", id: unassigned }, draft, null), false);
  assert.equal(await proposeGuide(db, staff, asset, { ...draft, stop: "" }, null), false);
  assert.equal(await proposeGuide(db, staff, asset, { ...draft, steps: [""] }, null), false);
  assert.ok(await proposeGuide(db, staff, asset, { ...draft, state: "approved" }, null));
  assert.equal(await proposeGuide(db, staff, asset, draft, null), false);
  const [pending] = await listGuides(db, staff, targets);
  assert.deepEqual(pending.draft, draft);
  assert.equal(pending.state, "pending");
  assert.equal(pending.author, "Staff");
  assert.equal(pending.reviewer, null);
  assert.deepEqual(await listGuides(db, peer, targets), []);
  assert.deepEqual(await listGuides(db, elsewhere, targets), []);
  assert.deepEqual(await listGuides(db, foreignAdmin, targets), []);
  assert.deepEqual(await listGuides(db, approver, targets, "invalid"), []);
  assert.deepEqual(await listGuides(db, approver, targets, randomUUID()), []);
  assert.deepEqual(await listGuides(db, approver, targets, pending.id), [pending]);
  for (const scope of [staff, elsewhere, foreignAdmin]) {
    assert.equal(await reviewGuide(db, scope, pending.id, "approved"), false);
  }
  // A stale tab cannot publish a draft after the unit moves out of scope.
  const move = (locationId: string) => db.update(schema.assets).set({ locationId }).where(eq(schema.assets.id, unit));
  await move(offsite);
  assert.deepEqual(await listGuides(db, approver, await guideTargets(db, approver)), []);
  assert.equal(await reviewGuide(db, approver, pending.id, "approved"), false);
  await move(room);
  assert.ok(await reviewGuide(db, approver, pending.id, "approved"));
  assert.equal(await reviewGuide(db, approver, pending.id, "rejected"), false);
  const visible = async () => listGuides(db, peer, await guideTargets(db, peer));
  const [approved] = await visible();
  assert.equal(approved.reviewer, "Reviewer");
  assert.equal(approved.target.locationId, room);
  assert.equal(approved.state, "approved");

  const procedure = { ...draft, kind: "procedure", title: "Set up the auditorium" };
  assert.equal(await proposeGuide(db, staff, targets[1], procedure, approved.id), false);
  assert.ok(await proposeGuide(db, staff, targets[1], procedure, null));
  for (const title of ["No image", "Blank display"]) {
    assert.ok(await proposeGuide(db, staff, asset, { ...draft, title }, approved.id));
  }
  assert.deepEqual(await visible(), [approved]);
  const updates = (await listGuides(db, approver, [asset])).filter(g => g.replaces === approved.id);
  assert.equal(updates.length, 2);
  assert.ok(await reviewGuide(db, approver, updates[0].id, "approved"));
  assert.equal(await reviewGuide(db, approver, updates[1].id, "approved"), false);
  assert.ok(await reviewGuide(db, approver, updates[1].id, "rejected"));
  assert.equal((await visible())[0].id, updates[0].id);
  assert.ok(await reviewGuide(db, approver, updates[0].id, "archived"));
  assert.deepEqual(await visible(), []);
  const [roomGuide] = await listGuides(db, approver, [targets[1]]);
  assert.ok(await reviewGuide(db, approver, roomGuide.id, "approved"));
  assert.deepEqual((await visible())[0].target, targets[1]);
  assert.deepEqual(await listGuides(db, approver, [asset]), []);
  const history = await db.select().from(schema.facilityGuides);
  assert.equal(history.filter(g => g.state === "archived" && g.reviewedBy && g.archivedBy).length, 2);
  assert.deepEqual(await unassignedEquipment(db, staff), []);
  assert.deepEqual((await unassignedEquipment(db, approver)).map(u => u.id), [unassigned]);
  assert.equal(await publishPreview(db, staff, asset, draft, null), null);
  assert.equal(await publishPreview(db, approver, asset, { ...draft, stop: "" }, null), null);
  const direct = await publishPreview(db, approver, asset, draft, null);
  assert.ok(direct);
  assert.equal(await publishPreview(db, approver, asset, draft, direct), null);
  const replacement = await publishPreview(db, approver, asset, { ...draft, title: "Screen is dark" }, direct);
  assert.ok(replacement);
  assert.deepEqual(await listGuides(db, peer, [asset], direct), []);
  assert.equal((await listGuides(db, peer, [asset], replacement))[0].reviewer, "Reviewer");
  assert.equal(await publishPreview(db, approver, asset, draft, direct), null);
});
