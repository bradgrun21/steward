import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { recordOptOut } from "./sms";
import { facilitiesMatch } from "./facilities-match";
import type { Session } from "./auth";
import { operate, operations, type Draft, type Job } from "./owner-operations";
import { FOOTER } from "./sms-templates";

const approve = (token: string) => ({ mode: "approve", approved: true, token });
const checked = (token: string) => ({ mode: "checked", checked: true, token });
const minute = 60_000;
const now = Date.parse("2027-01-04T13:00:00Z");

test("private facilities and vendor coordinators with simulated delivery", async (t) => {
  const pg = new PGlite();
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const previous = cache.__stewardDb;
  const env = process.env;
  t.after(async () => {
    cache.__stewardDb = previous;
    process.env = env;
    await pg.close();
  });
  const db = drizzle(pg, { schema });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, users, vendors, workOrders, workOrderEvents, ownerBinding, ownerRecords } = schema;
  const [home, bakery, school] = await db.insert(organizations).values([
    { name: "Home", slug: "home" },
    { name: "Bakery", slug: "bakery", smsName: "Bakery" },
    { name: "School", slug: "school" },
  ]).returning();
  const [owner, other, baker] = await db.insert(users).values([
    { orgId: home.id, name: "Owner", email: "owner@example.org", passwordHash: "", role: "admin", siteAdmin: true },
    { orgId: home.id, name: "Other", email: "other@example.org", passwordHash: "", role: "admin", siteAdmin: true },
    { orgId: bakery.id, name: "Baker", email: "baker@example.org", passwordHash: "", phone: "2125550101", smsConsentAt: new Date(now) },
  ]).returning();
  await db.insert(ownerBinding).values({ ownerId: owner.id, orgId: home.id });
  const session: Session = { user: { ...owner, role: "admin" }, org: home, home: null, siteAdmin: true, hidden: [] };
  const [supplier, outside] = await db.insert(vendors).values([
    { orgId: bakery.id, name: "Oven service", trades: ["Kitchen"], email: "service@example.org", phone: "2125550102", smsConsentAt: new Date(now) },
    { orgId: school.id, name: "School service", trades: ["Kitchen"], email: "outside@example.org" },
  ]).returning();
  const order = { id: randomUUID(), orgId: bakery.id, number: 42, title: "Oven down", category: "Kitchen", createdById: baker.id };
  const schoolOrder = { id: randomUUID(), orgId: school.id, number: 42, title: "Mixer", category: "Kitchen" };
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected network request");
  });
  t.mock.timers.enable({ apis: ["Date"], now });
  const sent: Draft[] = [];
  let outcome: "sent" | "failed" | "uncertain" | "throw";
  async function send(copy: Draft) {
    sent.push(structuredClone(copy));
    if (outcome === "throw") throw new Error("Lost connection");
    return outcome;
  }
  t.beforeEach(async () => {
    t.mock.timers.setTime(now);
    process.env = {
      ...env, ANTHROPIC_API_KEY: "", EMAIL_FROM: "sender@example.org", RESEND_API_KEY: "fixture",
      TWILIO_ACCOUNT_SID: "fixture", TWILIO_AUTH_TOKEN: "fixture", TWILIO_PHONE_NUMBER: "+12125550100",
    };
    outcome = "sent";
    sent.length = 0;
    await db.delete(ownerRecords);
    await db.delete(workOrders);
    await db.update(users).set({ active: true });
    await db.update(vendors).set({ smsConsentAt: new Date(now), email: supplier.email }).where(eq(vendors.id, supplier.id));
    await db.insert(workOrders).values([order, schoolOrder]);
  });
  t.afterEach(() => assert.equal(network.mock.callCount(), 0));

  const current = async () => (await operations(db, session)).jobs.find(j => j.id === order.id)!;
  const change = (job: Job, command: unknown) => operate(db, session, job.id, job.revision, command, send);
  const preview = (job: Job, route = job.routes.find(r => r.role === "vendor" && r.channel === "email")!) => ({
    mode: "preview", role: route.role, stamp: job.stamp, routeId: route.id, recipient: route.recipient,
    subject: "Work order 42", body: "Can you confirm availability?",
  });
  async function review(role: "facilities" | "vendor" = "vendor", channel: "sms" | "email" = "email") {
    const job = await current();
    const route = job.routes.find(r => r.role === role && r.channel === channel);
    assert.ok(route?.configured);
    assert.ok((await change(job, preview(job, route))).notice);
    const saved = await current();
    assert.equal(saved.draft?.state, "review");
    assert.equal(sent.length, 0);
    return { saved, draft: saved.draft, approval: approve(saved.draft.token) };
  }

  await t.test("only the bound active owner in the home dashboard can read, preview or approve", async () => {
    const { saved, approval } = await review();
    for (const denied of [null, { ...session, home }, { ...session, siteAdmin: false },
      { ...session, user: { ...session.user, id: other.id } }]) {
      await assert.rejects(operations(db, denied), /No access/);
      for (const action of [preview(saved), approval]) {
        assert.ok((await operate(db, denied, saved.id, saved.revision, action, send)).error);
      }
    }
    const [row] = await db.select().from(ownerRecords);
    assert.equal(row.orgId, home.id);
    assert.equal(row.ownerId, owner.id);
    await db.update(users).set({ active: false }).where(eq(users.id, owner.id));
    await assert.rejects(operations(db, session), /No access/);
    assert.ok((await change(saved, approval)).error);
    assert.equal(sent.length, 0);
  });

  await t.test("client contacts cannot be substituted across organizations, roles or channels", async () => {
    const job = await current();
    const schoolJob = (await operations(db, session)).jobs.find(j => j.id === schoolOrder.id)!;
    const foreign = schoolJob.routes.find(r => r.vendorId === outside.id)!;
    assert.ok(foreign);
    assert.ok(job.routes.every(r => r.vendorId === supplier.id || r.userId === baker.id));
    assert.ok(!schoolJob.routes.some(r => r.userId === baker.id || r.vendorId === supplier.id));
    const original = preview(job);
    for (const action of [
      preview(job, foreign), { ...original, recipient: foreign.recipient }, { ...original, role: "facilities" },
      { ...original, channel: "sms" }, { ...original, subject: "Hi\nCc: other@example.org" },
      { ...original, subject: "" }, { ...original, stamp: schoolJob.stamp },
    ]) assert.ok((await change(job, action)).error);
    process.env.RESEND_API_KEY = "";
    assert.ok((await change(job, original)).error);
    assert.equal((await current()).draft, undefined);
    assert.equal(sent.length, 0);
  });

  await t.test("pending, rejected and held work blocks vendor contact while facilities can request details", async () => {
    const original = preview(await current());
    for (const values of [
      { approvalStatus: "pending" }, { approvalStatus: "rejected" }, { approvalStatus: "approved", status: "on_hold" },
    ] as const) {
      await db.update(workOrders).set(values).where(eq(workOrders.id, order.id));
      const job = await current();
      assert.ok(job.hold);
      assert.ok(!job.routes.some(r => r.role === "vendor"));
      assert.ok((await change(job, { ...original, stamp: job.stamp })).error);
    }
    const { draft } = await review("facilities");
    assert.equal(draft.route.recipient, baker.email);
  });

  await t.test("consent, sender and recipient are checked again at approval", async () => {
    const { saved, approval, draft } = await review("vendor", "sms");
    assert.equal(draft.text, "Bakery: " + draft.body + " " + FOOTER);
    assert.equal(draft.route.recipient, "+12125550102");
    await db.update(vendors).set({ smsConsentAt: null }).where(eq(vendors.id, supplier.id));
    assert.equal((await current()).stale, true);
    assert.ok((await change(saved, approval)).error);
    const mail = await review();
    process.env.EMAIL_FROM = "changed@example.org";
    assert.ok((await change(mail.saved, mail.approval)).error);
    process.env.EMAIL_FROM = "sender@example.org";
    await db.update(vendors).set({ email: "new@example.org" }).where(eq(vendors.id, supplier.id));
    assert.ok((await change(mail.saved, mail.approval)).error);
    assert.equal(sent.length, 0);
  });

  await t.test("public contacts require current SMS permission and Asana orders stay out of the queue", async () => {
    await db.update(workOrders).set({
      source: "public", createdById: null, reporterContact: "(212) 555-0109", reporterSmsConsent: true,
    }).where(eq(workOrders.id, order.id));
    const { saved, approval, draft } = await review("facilities", "sms");
    assert.equal(draft.route.recipient, "+12125550109");
    assert.equal(await recordOptOut("+12125550109"), 1);
    assert.ok(!(await current()).routes.some(r => r.role === "facilities"));
    assert.ok((await change(saved, approval)).error);
    await db.update(workOrders).set({ asanaItemId: randomUUID() }).where(eq(workOrders.id, order.id));
    assert.equal(await current(), undefined);
    assert.ok((await change(saved, preview(saved))).error);
    assert.equal(sent.length, 0);
  });

  await t.test("renaming the site or reassigning work invalidates an existing preview", async () => {
    const [site] = await db.insert(schema.locations).values({ orgId: bakery.id, name: "Counter" }).returning();
    await db.update(workOrders).set({ locationId: site.id }).where(eq(workOrders.id, order.id));
    const first = await review();
    await db.update(schema.locations).set({ name: "Kitchen" }).where(eq(schema.locations.id, site.id));
    assert.ok((await change(first.saved, first.approval)).error);
    const second = await review();
    await db.update(workOrders).set({ assignedToId: baker.id }).where(eq(workOrders.id, order.id));
    assert.ok((await change(second.saved, second.approval)).error);
    assert.equal(sent.length, 0);
  });

  await t.test("work changes, timeline updates, expiry and closure invalidate approval", async () => {
    const first = await review();
    await db.update(workOrders).set({ title: "Updated scope" }).where(eq(workOrders.id, order.id));
    assert.equal((await current()).stale, true);
    assert.ok((await change(first.saved, first.approval)).error);
    const second = await review();
    await db.insert(workOrderEvents).values({ orgId: bakery.id, workOrderId: order.id, type: "comment", body: "Already fixed" });
    assert.ok((await change(second.saved, second.approval)).error);
    const third = await review();
    t.mock.timers.tick(1440 * minute);
    assert.ok((await change(third.saved, third.approval)).error);
    const fourth = await review();
    await db.update(workOrders).set({ status: "done" }).where(eq(workOrders.id, order.id));
    assert.equal(await current(), undefined);
    assert.ok((await change(fourth.saved, fourth.approval)).error);
    assert.equal(sent.length, 0);
  });

  await t.test("editing replaces the preview and approval token, discard cancels it", async () => {
    const { saved, draft, approval } = await review();
    const edit = { ...preview(saved), body: "Please quote the repair first." };
    assert.ok((await change(saved, edit)).notice);
    const revised = await current();
    assert.notEqual(revised.draft?.token, draft.token);
    assert.equal(revised.draft?.body, edit.body);
    assert.ok((await change(saved, approval)).error);
    assert.ok((await change(revised, approval)).error);
    assert.ok((await change(revised, { mode: "discard" })).notice);
    const discarded = await current();
    assert.equal(discarded.draft, undefined);
    assert.ok((await change(discarded, approve(revised.draft!.token))).error);
    assert.equal(sent.length, 0);
  });

  await t.test("one explicit approval sends one immutable copy even under concurrent clicks and replay", async () => {
    const { draft, saved, approval } = await review();
    for (const extra of [
      { approved: false }, { approved: "true" }, { token: randomUUID() }, { body: "New text" },
      { recipient: outside.email }, { subject: "New subject" }, { routeId: "reporter:email" },
    ]) assert.ok((await change(saved, { ...approval, ...extra })).error);
    assert.equal(sent.length, 0);
    const results = await Promise.all([change(saved, approval), change(saved, approval)]);
    assert.equal(results.filter(r => r.notice).length, 1);
    assert.equal(results.filter(r => r.error).length, 1);
    const after = await current();
    assert.equal(after.draft, undefined);
    assert.ok(after.waiting);
    assert.equal(Date.parse(after.followAt!), now + 1440 * minute);
    assert.ok((await change(saved, approval)).error);
    assert.ok((await change(after, approval)).error);
    assert.deepEqual(sent, [{ ...draft, state: "sending" }]);
    const accepted = (await operations(db, session)).activity.find(a => a.note === "Accepted by provider");
    assert.deepEqual(accepted?.copy, { route: draft.route, subject: draft.subject, body: draft.body, text: draft.text });
    const [unchanged] = await db.select().from(workOrders).where(eq(workOrders.id, order.id));
    assert.equal(unchanged.status, "open");
    assert.equal(unchanged.vendorId, null);
    assert.equal(unchanged.vendorToken, null);
    assert.equal(unchanged.reminderDays, null);
  });

  await t.test("urgent facilities texts keep the approved footer and only set a private 15-minute follow-up", async () => {
    await db.update(workOrders).set({ priority: "urgent" }).where(eq(workOrders.id, order.id));
    const { saved, approval, draft } = await review("facilities", "sms");
    assert.ok((await change(saved, approval)).notice);
    assert.equal(sent[0].route.userId, baker.id);
    assert.equal(sent[0].text, "Bakery: " + draft.body + " " + FOOTER);
    const waiting = await current();
    assert.equal(Date.parse(waiting.followAt!), now + 15 * minute);
    t.mock.timers.tick(15 * minute);
    assert.equal((await current()).waiting, false);
    assert.equal(sent.length, 1);
  });

  await t.test("follow-ups are internal, cancellable, and return to attention on new work", async () => {
    for (const minutes of [60, 0, 1440]) {
      const job = await current();
      assert.ok((await change(job, { mode: "follow", minutes, stamp: job.stamp })).notice);
      assert.equal((await current()).waiting, minutes > 0);
    }
    await db.update(workOrders).set({ status: "in_progress" }).where(eq(workOrders.id, order.id));
    const updated = await current();
    assert.ok(updated.changed);
    assert.equal(updated.waiting, false);
    assert.equal(updated.followAt, undefined);
    assert.equal(sent.length, 0);
  });

  await t.test("the sending lock is persisted before contacting the provider and cannot be cleared early", async () => {
    const { saved, approval, draft } = await review();
    const result = await operate(db, session, saved.id, saved.revision, approval, async copy => {
      const pending = await current();
      assert.equal(pending.draft?.state, "sending");
      assert.ok((await change(pending, approval)).error);
      assert.ok((await change(pending, checked(draft.token))).error);
      assert.ok((await change(pending, { mode: "discard" })).error);
      return send(copy);
    });
    assert.ok(result.notice);
    assert.equal(sent.length, 1);
    assert.equal((await current()).draft, undefined);
  });

  for (const delivery of ["throw", "uncertain"] as const) {
    await t.test(delivery + " locks the draft until manually checked without a retry", async () => {
      outcome = delivery;
      const { saved, approval, draft } = await review();
      assert.ok((await change(saved, approval)).error);
      const locked = await current();
      assert.equal(locked.draft?.state, "uncertain");
      for (const action of [approval, preview(locked), { mode: "discard" }, checked(randomUUID()),
        { ...checked(draft.token), checked: false }, { mode: "follow", minutes: 15, stamp: locked.stamp }]) {
        assert.ok((await change(locked, action)).error);
      }
      assert.ok((await change(locked, checked(draft.token))).notice);
      const cleared = await current();
      assert.equal(cleared.draft, undefined);
      assert.equal(cleared.waiting, false);
      assert.ok((await change(cleared, approval)).error);
      assert.equal(sent.length, 1);
    });
  }

  await t.test("a definite failure consumes approval and leaves no pending retry", async () => {
    outcome = "failed";
    const { saved, approval } = await review();
    assert.ok((await change(saved, approval)).error);
    const failed = await current();
    assert.equal(failed.draft, undefined);
    assert.equal(failed.waiting, false);
    assert.ok((await operations(db, session)).activity.some(a => a.note === "Send failed"));
    assert.ok((await change(failed, approval)).error);
    assert.equal(sent.length, 1);
  });

  const [manager] = await db.insert(users).values({
    orgId: bakery.id, name: "Store manager", email: "store@example.org",
    passwordHash: "", phone: "2125550103", smsConsentAt: new Date(now),
  }).returning();

  async function contacts() {
    await db.update(users).set({ smsConsentAt: new Date(now) }).where(eq(users.id, manager.id));
    await db.update(workOrders).set({ assignedToId: manager.id }).where(eq(workOrders.id, order.id));
    const job = await current();
    const first = job.routes.find(r => r.channel === "sms" && r.userId === baker.id);
    const second = job.routes.find(r => r.channel === "sms" && r.userId === manager.id);
    assert.ok(first && second);
    const group = {
      ...preview(job, first),
      body: "Work order #42. Can you confirm the oven is working again?",
      additional: [{ routeId: second.id, recipient: second.recipient }],
    };
    return { job, first, second, group };
  }

  async function reviewGroup() {
    const { job, first, second, group } = await contacts();
    assert.ok((await change(job, group)).notice);
    const saved = await current();
    const draft = saved.draft;
    assert.ok(draft);
    assert.equal(draft.route.id, first.id);
    assert.deepEqual(draft.additional?.map(r => r.id), [second.id]);
    assert.equal(sent.length, 0);
    return { saved, draft, approval: { ...approve(draft.token), count: 2 } };
  }

  await t.test("a group preview admits only distinct eligible Facilities numbers on the same job", async () => {
    const { job, first, group } = await contacts();
    const vendor = job.routes.find(r => r.channel === "sms" && r.vendorId)!;
    const email = job.routes.find(r => r.channel === "email" && r.userId === baker.id)!;
    for (const command of [
      { ...preview(job, vendor), additional: group.additional },
      { ...preview(job, email), additional: group.additional },
      ...[first, vendor, email].map(r => ({ ...group, additional: [{ routeId: r.id, recipient: r.recipient }] })),
      { ...group, additional: [{ ...group.additional[0], recipient: "+12125550166" }] },
      { ...group, additional: [{ ...group.additional[0], routeId: other.id + ":sms" }] },
      { ...group, additional: Array(10).fill(group.additional[0]) },
    ]) assert.ok((await change(job, command)).error);
    assert.equal((await current()).draft, undefined);
    assert.equal(sent.length, 0);
  });

  await t.test("group approval is single use and preserves each private confirmation request", async () => {
    const { saved, approval, draft } = await reviewGroup();
    for (const cmd of [
      approve(draft.token), { ...approval, count: 3 }, { ...approval, additional: [] },
    ]) assert.ok((await change(saved, cmd)).error);
    assert.equal(sent.length, 0);
    const results = await Promise.all([change(saved, approval), change(saved, approval)]);
    assert.equal(results.filter(r => r.notice).length, 1);
    const after = await current();
    assert.equal(after.draft, undefined);
    assert.ok((await change(after, approval)).error);
    assert.deepEqual(sent.map(d => d.route.userId), [baker.id, manager.id]);
    for (const entry of sent) {
      assert.equal(entry.text, draft.text);
      assert.equal(entry.additional, undefined);
      const { userId, recipient } = entry.route;
      await db.insert(schema.smsMessages).values({
        orgId: bakery.id, workOrderId: order.id, userId, direction: "out", phone: recipient.slice(1),
        body: entry.text, createdAt: new Date(now),
      });
      const verified = await facilitiesMatch(db, recipient, "It works now.");
      assert.equal(verified.match?.userId, userId);
    }
  });

  await t.test("a hold or opt-out on the second number stops approval before the first text", async () => {
    const { saved, approval, draft } = await reviewGroup();
    const phone = draft.additional![0].recipient;
    await db.insert(schema.contractorReplies).values({
      phone, body: "Which job?", providerId: randomUUID(),
      insight: { kind: "unclear", source: "rules", timing: null, amounts: [], summary: "" },
    });
    assert.match((await change(saved, approval)).error ?? "", /waiting for a match/);
    await db.delete(schema.contractorReplies).where(eq(schema.contractorReplies.phone, phone));
    await recordOptOut(phone);
    assert.ok((await current()).stale);
    assert.ok((await change(saved, approval)).error);
    assert.equal(sent.length, 0);
  });

  await t.test("consent is checked again between texts and accepted recipients are never retried", async () => {
    const { saved, approval, draft } = await reviewGroup();
    const result = await operate(db, session, saved.id, saved.revision, approval, async copy => {
      await recordOptOut(draft.additional![0].recipient);
      return send(copy);
    });
    assert.match(result.error ?? "", /Accepted by provider for Baker.*Not sent to Store manager/);
    const after = await current();
    assert.equal(after.draft, undefined);
    assert.ok((await change(after, approval)).error);
    assert.deepEqual(sent.map(d => d.route.userId), [baker.id]);
  });

  await t.test("uncertain group delivery locks one recipient and skips the rest", async () => {
    const { saved, approval, draft } = await reviewGroup();
    outcome = "uncertain";
    assert.match((await change(saved, approval)).error ?? "", /Check delivery to Baker.*Not attempted for Store manager/);
    const locked = await current();
    assert.equal(locked.draft?.state, "uncertain");
    assert.equal(locked.draft?.route.userId, baker.id);
    assert.equal(locked.draft?.additional, undefined);
    assert.ok((await change(locked, checked(draft.token))).notice);
    assert.ok((await change(await current(), approval)).error);
    assert.deepEqual(sent.map(d => d.route.userId), [baker.id]);
  });

  await t.test("the next provider call has its own persisted lock and keeps the prior acceptance", async () => {
    const { saved, approval } = await reviewGroup();
    const result = await operate(db, session, saved.id, saved.revision, approval, async copy => {
      if (copy.route.userId === manager.id) {
        const pending = await current();
        assert.equal(pending.lastSent?.copy?.route.userId, baker.id);
        assert.equal(pending.draft?.route.userId, manager.id);
        assert.equal(pending.draft?.state, "sending");
        assert.equal(pending.draft?.additional, undefined);
        outcome = "failed";
      }
      return send(copy);
    });
    assert.match(result.error ?? "", /Accepted by provider for Baker.*Not sent to Store manager.*declined/);
    const after = await current();
    assert.equal(after.draft, undefined);
    assert.equal(after.waiting, false);
    assert.ok((await change(after, approval)).error);
    assert.deepEqual(sent.map(d => d.route.userId), [baker.id, manager.id]);
  });
});
