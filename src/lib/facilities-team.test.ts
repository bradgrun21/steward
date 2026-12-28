import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { facilitiesMatch } from "./facilities-match";
import { readFacilitiesTeam, writeFacilitiesTeam } from "./facilities-team";
import { readOrders } from "./ops-data";
import { localInsight } from "./reply-insight";

test("Facilities SMS lists stay private and scoped to the job", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, ownerBinding, ownerRecords, users, locations, assets, workOrders, smsMessages } = schema;
  const [home, org] = await db.insert(organizations).values([
    { name: "Home", slug: "home" },
    { name: "Client", slug: "client" },
  ]).returning();
  const orgId = org.id;
  const sent = new Date(Date.now() - 60_000);
  const consent = new Date(+sent - 60_000);
  const account = (name: string, phone: string) => ({
    orgId, name, email: name + "@example.test", phone, smsConsentAt: consent, passwordHash: "",
  });
  const [owner, assigned, client, manager, unused, hidden, inactive, optedOut, invalid] =
    await db.insert(users).values([
      { ...account("Owner", "2125550100"), orgId: home.id, role: "admin", siteAdmin: true },
      account("Assigned", "(212) 555-0101"),
      { ...account("Client", "2125550102"), role: "client" },
      { ...account("Manager", "2125550103"), role: "admin" },
      account("Unassociated", "2125550104"),
      { ...account("Hidden", "2125550105"), hiddenTabs: ["work-orders"] },
      { ...account("Inactive", "2125550106"), active: false },
      { ...account("OptedOut", "2125550107"), smsConsentAt: null },
      account("Invalid", "123"),
    ]).returning();
  const scope = { orgId: home.id, ownerId: owner.id };
  await db.insert(ownerBinding).values(scope);
  const [north, south, foreign] = await db.insert(locations).values([
    { orgId, name: "North" }, { orgId, name: "South" }, { orgId: home.id, name: "Other" },
  ]).returning();
  const [room] = await db.insert(locations).values({ orgId, parentId: north.id, name: "Hall" }).returning();
  const [unit] = await db.insert(assets).values({ orgId, locationId: room.id, name: "AC", code: "AC01" }).returning();
  const [work, other, visitor] = await db.insert(workOrders).values([
    { orgId, number: 57, title: "AC", assetId: unit.id, assignedToId: assigned.id },
    { orgId, number: 58, title: "Roof", locationId: south.id, assignedToId: client.id },
    {
      orgId, number: 59, title: "Gate", source: "public", assignedToId: assigned.id,
      reporterName: "Visitor", reporterContact: "+12125550101", reporterSmsConsent: true,
    },
  ]).returning();
  const read = async (id = work.id) => (await readOrders(db, id))[0];
  const directory = () => readFacilitiesTeam(db, orgId, north.id);
  const save = (site: string | null, ids: string[], revision = 0) =>
    writeFacilitiesTeam(db, scope, orgId, site, revision, ids);

  await t.test("only the active owner can associate eligible contacts with a site or organization", async () => {
    await db.insert(ownerRecords).values([
      { ...scope, ownerId: assigned.id, key: "facilities:" + orgId + ":all", content: { users: [unused.id] } },
      { ...scope, orgId, key: "facilities:" + orgId + ":" + north.id, content: { users: [unused.id] } },
    ]);
    assert.deepEqual((await directory()).people, [
      { id: assigned.id, name: assigned.name, phone: "+12125550101" },
      { id: client.id, name: client.name, phone: "+12125550102" },
      { id: manager.id, name: manager.name, phone: "+12125550103" },
      { id: unused.id, name: unused.name, phone: "+12125550104" },
    ]);
    assert.deepEqual((await read()).routes.map((r) => r.userId), [assigned.id]);
    assert.deepEqual((await read(other.id)).routes, []); // no automatic client routes
    for (const user of [owner, hidden, inactive, optedOut, invalid]) {
      await db.update(workOrders).set({ assignedToId: user.id }).where(eq(workOrders.id, other.id));
      assert.deepEqual((await read(other.id)).routes, []);
      assert.equal(await save(null, [manager.id, user.id]), false);
    }
    assert.equal(await writeFacilitiesTeam(db, { ...scope, orgId }, orgId, null, 0, [manager.id]), false);
    assert.equal(await writeFacilitiesTeam(db, { ...scope, ownerId: manager.id }, orgId, null, 0, []), false);
    for (const site of [room.id, foreign.id, "invalid"])
      assert.equal(await save(site, [manager.id]), false);
    assert.equal(await save(null, [manager.id, manager.id]), false);
    assert.equal(await save(null, [manager.id]), true);
    assert.equal(await save(null, [unused.id]), false);
    assert.equal(await save(north.id, [client.id, assigned.id]), true);
    const team = await directory();
    assert.deepEqual(team.all, { revision: 1, users: [manager.id] });
    assert.deepEqual(team.site, { revision: 1, users: [client.id, assigned.id] });
    const order = await read();
    assert.equal(order.siteId, north.id);
    assert.deepEqual(order.routes.map((r) => [r.userId, r.label]), [
      [assigned.id, "Assigned"], [client.id, "North"], [manager.id, "All locations"],
    ]);
    assert.deepEqual((await read(other.id)).routes.map((r) => r.userId), [manager.id]);
    const publicOrder = await read(visitor.id);
    assert.equal(publicOrder.siteId, null);
    assert.deepEqual(publicOrder.routes.map((r) => r.id), ["reporter:sms", "team:" + manager.id + ":sms"]);
  });

  await t.test("only the approved team route can verify while contact and site eligibility still hold", async () => {
    const route = (await read()).routes.find((r) => r.userId === client.id)!;
    const body = "Work order #57. Can you confirm the AC is cooling normally now?";
    const text = org.name + ": " + body + " Reply STOP to opt out.";
    const event = (note: string, id?: string) => ({
      at: sent.toISOString(), note, copy: { body, text, route: { ...route, id } },
    });
    const key = "ops:" + work.id;
    await db.insert(ownerRecords).values({ ...scope, key, content: { history: [] } });
    await db.insert(smsMessages).values({
      orgId, workOrderId: work.id, userId: client.id, direction: "out",
      phone: route.recipient.slice(1), body: text, createdAt: sent,
    });
    const matched = async () => (await facilitiesMatch(db, route.recipient, "#57 verified")).match?.userId;
    async function log(approved?: string, accepted?: string) {
      const history = [event("Accepted by provider", accepted), event("Approved for sending", approved)];
      await db.update(ownerRecords).set({ content: { history } }).where(eq(ownerRecords.key, key));
    }
    await log();
    assert.equal(await matched(), undefined);
    await log(client.id + ":sms", route.id);
    assert.equal(await matched(), undefined);
    await log(route.id, route.id);
    assert.equal(await matched(), client.id);
    await db.update(workOrders).set({ locationId: south.id }).where(eq(workOrders.id, work.id));
    assert.equal(await matched(), undefined);
    await db.update(workOrders).set({ locationId: room.id }).where(eq(workOrders.id, work.id));
    assert.equal(await matched(), client.id);
    for (const smsConsentAt of [null, new Date(Date.now() + 60_000)]) {
      await db.update(users).set({ smsConsentAt }).where(eq(users.id, client.id));
      assert.equal(await matched(), undefined);
      assert.ok(!(await read()).routes.some((r) => r.userId === client.id));
    }
    await db.update(users).set({ smsConsentAt: consent }).where(eq(users.id, client.id));
    assert.equal(await save(north.id, [], 1), true);
    assert.equal(await save(north.id, [client.id], 1), false);
    assert.deepEqual((await directory()).site, { users: [], revision: 2 });
    assert.equal(await matched(), undefined);
  });

  await t.test("matched texts change the preview stamp while reviews and foreign texts do not", async () => {
    const replies = schema.contractorReplies;
    const stamp = async () => (await read()).stamp;
    const before = await stamp();
    const body = "My ETA is 10:45 AM.";
    const message = { workOrderId: work.id, phone: "+12125550108", body, insight: localInsight(body), receivedAt: sent };
    await db.insert(replies).values({ ...message, providerId: "foreign", orgId: home.id });
    assert.equal(await stamp(), before);
    await db.insert(replies).values({ ...message, providerId: "first", orgId });
    const updated = await stamp();
    assert.notEqual(updated, before);
    await db.update(replies).set({ reviewedAt: new Date() }).where(eq(replies.orgId, orgId));
    assert.equal(await stamp(), updated);
    await db.insert(replies).values({ ...message, providerId: "second", orgId });
    assert.notEqual(await stamp(), updated);
  });
});
