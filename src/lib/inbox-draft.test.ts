import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import type { Session } from "./auth";
import { canDraftInInbox, threadOrder, threadView } from "./inbox-draft";
import { operate, operations } from "./owner-operations";
import { localInsight } from "./reply-insight";

test("private Inbox drafts stay inside the selected client, work order and thread", async (t) => {
  const pg = new PGlite();
  const previous = process.env;
  t.after(async () => {
    process.env = previous;
    await pg.close();
  });
  process.env = {
    ...previous, TWILIO_ACCOUNT_SID: "fixture", TWILIO_AUTH_TOKEN: "fixture",
    TWILIO_PHONE_NUMBER: "+12125550100", ANTHROPIC_API_KEY: "",
  };
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected request"); });
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, users, vendors, ownerBinding, workOrders, contractorReplies, smsMessages } = schema;
  const [home, bakery] = await db.insert(organizations).values([
    { name: "Home", slug: "home" }, { name: "Bakery", slug: "bakery", timezone: "America/Chicago" },
  ]).returning();
  const [operator, other, manager] = await db.insert(users).values([
    { orgId: home.id, name: "Owner", email: "owner@example.org", passwordHash: "", role: "admin", siteAdmin: true },
    { orgId: home.id, name: "Other", email: "other@example.org", passwordHash: "", role: "admin", siteAdmin: true },
    { orgId: bakery.id, name: "Manager", email: "manager@example.org", passwordHash: "", role: "admin",
      phone: "2125550109", smsConsentAt: new Date() },
  ]).returning();
  await db.insert(ownerBinding).values({ ownerId: operator.id, orgId: home.id });
  const session: Session = { user: { ...operator, role: "admin" }, org: home, siteAdmin: true, home: null, hidden: [] };
  const switched: Session = { ...session, user: { ...session.user, orgId: bakery.id }, org: bakery, home };
  const phone = "12125550101";
  const [local, service] = await db.insert(vendors).values([
    { orgId: home.id, name: "Home contractor", phone, smsConsentAt: new Date() },
    { orgId: bakery.id, name: "Bakery contractor", phone, smsConsentAt: new Date() },
  ]).returning();
  const [homeOrder, job] = await db.insert(workOrders).values([
    { orgId: home.id, number: 57, title: "Private home title", vendorId: local.id },
    { orgId: bakery.id, number: 57, title: "AC", description: "Private bakery description", nte: 500,
      vendorId: service.id, vendorStatus: "sent", createdById: manager.id, scheduledFor: "2026-12-28T10:00" },
  ]).returning();
  const ref = { id: job.id, phone };
  const here = { id: homeOrder.id, phone };
  async function current() {
    const result = await threadOrder(db, switched, ref);
    assert.ok(result);
    return threadView(result.job, phone);
  }
  await t.test("the bound owner can switch clients without exposing the portfolio or a different thread", async () => {
    assert.ok(await canDraftInInbox(db, session));
    assert.ok(await canDraftInInbox(db, switched));
    assert.equal((await threadOrder(db, session, here))?.job.orgId, home.id);
    assert.equal((await threadOrder(db, switched, ref))?.principal.org.id, home.id);
    await assert.rejects(operations(db, switched), /No access/);
    assert.equal(await threadOrder(db, session, ref), null);
    assert.equal(await threadOrder(db, switched, here), null);
    assert.equal(await threadOrder(db, switched, { ...ref, phone: "12125550109" }), null);
    assert.equal(await threadOrder(db, switched, { ...ref, phone: "+" + phone }), null);
    assert.equal(await threadOrder(db, switched, { ...ref, id: "invalid" }), null);
    const view = await current();
    assert.equal(view.vendor?.recipient, "+" + phone);
    assert.deepEqual(view.facilities.map(r => r.userId), [manager.id]);
    assert.doesNotMatch(JSON.stringify(view), /Private home|Private bakery|Home contractor|passwordHash|previousReplies/);
  });
  await t.test("client admins, unbound site admins, stale switched sessions and anonymous users are denied", async () => {
    const admin: Session = { ...switched, home: null, siteAdmin: false, user: { ...manager, role: "admin" } };
    for (const denied of [
      admin,
      { ...switched, user: { ...switched.user, id: other.id } },
      { ...switched, user: { ...switched.user, tokenVersion: operator.tokenVersion + 1 } },
      { ...switched, user: { ...switched.user, orgId: home.id } },
    ]) {
      assert.equal(await canDraftInInbox(db, denied), false);
      assert.equal(await threadOrder(db, denied, ref), null);
    }
    assert.equal(await threadOrder(db, null, ref), null);
    await db.update(users).set({ active: false }).where(eq(users.id, operator.id));
    assert.equal(await threadOrder(db, switched, ref), null);
    await db.update(users).set({ active: true }).where(eq(users.id, operator.id));
  });
  await t.test("the reviewed ETA survives and a later estimate invalidates the existing preview", async () => {
    const now = Date.parse("2026-12-28T12:45:00Z");
    t.mock.timers.enable({ apis: ["Date"], now });
    async function inbound(body: string, at: number, reviewed = false) {
      await db.insert(contractorReplies).values({
        orgId: bakery.id, workOrderId: job.id, vendorId: service.id, providerId: randomUUID(),
        phone: "+" + phone, body, insight: localInsight(body), facilityCandidates: [],
        receivedAt: new Date(at), reviewedAt: reviewed ? new Date(now) : null,
      });
    }
    await inbound("I can be there today at 10 AM. Service call is $125.", now - 3000, true);
    await inbound("My last job ran long. I’m running 45 minutes late.", now - 2000, true);
    await inbound("I’m on my way. ETA is 10:45 AM.", now - 1000, true);
    const eta = await current();
    assert.match(eta.vendorMessage, /10:45 AM/);
    assert.match(eta.facilityMessage, /10:45 AM/);
    assert.equal(eta.reviewId, null);
    assert.ok(eta.vendor);
    assert.ok((await operate(db, session, job.id, eta.revision, {
      mode: "preview", stamp: eta.stamp, role: "vendor", routeId: eta.vendor.id,
      recipient: eta.vendor.recipient, body: eta.vendorMessage, subject: "",
    })).notice);
    const estimate = "The blower motor failed. My estimate is $825 total to replace it. Should I go ahead?";
    await inbound(estimate, now);
    const updated = await current();
    assert.ok(updated.stale);
    assert.equal(updated.draft?.route.recipient, "+" + phone);
    assert.ok(updated.reviewId);
    assert.match(updated.variance ?? "", /325.+500/);
    assert.match(updated.vendorMessage, /\$125 service call/);
    assert.ok(updated.forward.includes(estimate));
    assert.doesNotMatch(updated.forward + updated.vendorMessage, /\$325|\$500|10:45 AM/);
    const alternate = "12125550107";
    await db.insert(smsMessages).values({
      orgId: bakery.id, workOrderId: job.id, direction: "in", phone: alternate, body: "On my way.",
    });
    const linked = await threadOrder(db, switched, { id: job.id, phone: alternate });
    assert.ok(linked);
    const view = threadView(linked.job, alternate);
    assert.equal(view.vendor, undefined);
    assert.equal(view.vendorMessage, "");
    assert.equal(view.forward, "");
    assert.equal(view.reviewId, null);
    assert.equal(view.draft, undefined);
    assert.ok(view.reason);
  });
  await t.test("a hold pauses vendor access and closed or imported work cannot open a draft", async () => {
    await db.update(workOrders).set({ status: "on_hold" }).where(eq(workOrders.id, job.id));
    const held = await current();
    assert.equal(held.hold, true);
    assert.equal(held.vendor, undefined);
    assert.equal(held.vendorMessage, "");
    assert.equal(held.facilities.length, 1);
    await db.update(workOrders).set({ status: "done" }).where(eq(workOrders.id, job.id));
    assert.equal(await threadOrder(db, switched, ref), null);
    await db.update(workOrders).set({ status: "open", asanaItemId: randomUUID() }).where(eq(workOrders.id, job.id));
    assert.equal(await threadOrder(db, switched, ref), null);
  });
  assert.equal(network.mock.callCount(), 0);
});
