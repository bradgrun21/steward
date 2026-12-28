import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema as s, type DB } from "@/db";
import { resolveContractor } from "./contractor-replies";
import { receiveText } from "./inbox";
import { operations, operate } from "./owner-operations";
import { localInsight } from "./reply-insight";
import type { Coordinator } from "./ops-data";
import type { Session } from "./auth";

const offer = "WO #56. I can be there tomorrow at 10 AM. Service call is $125.";
const estimate = "WO #56. Estimate is $685 total for the repair.";
const completion = "WO #81. AC fixed. It is working again.";
const confirmation = "Just verified the work is complete";

test("work order #56 from initial offer through the facilities confirmation, with isolated delivery", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg, { schema: s });
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const previous = cache.__stewardDb,
    env = process.env;
  const shared = "+12125550101",
    separate = "+12125550102";
  const base = "https://steward.test";
  t.after(async () => {
    cache.__stewardDb = previous;
    process.env = env;
    await pg.close();
  });
  cache.__stewardDb = Promise.resolve(db);
  process.env = {
    ...env,
    APP_URL: base,
    ANTHROPIC_API_KEY: "",
    EMAIL_FROM: "",
    RESEND_API_KEY: "",
    TWILIO_ACCOUNT_SID: "sim",
    TWILIO_AUTH_TOKEN: "simulation",
    TWILIO_API_BASE: base,
    TWILIO_PHONE_NUMBER: "+12125550103",
  };
  const deliveries: { phone: string; text: string }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, base + "/2010-04-01/Accounts/sim/Messages.json");
    const params = init.body as URLSearchParams;
    deliveries.push({ phone: params.get("To")!, text: params.get("Body")! });
    return Response.json({ sid: randomUUID() }, { status: 201 });
  });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [org] = await db
    .insert(s.organizations)
    .values({ name: "Test facilities", slug: "test-facilities" })
    .returning();
  const [user, outsider] = await db
    .insert(s.users)
    .values(
      ["owner", "admin"].map((name) => ({
        name,
        orgId: org.id,
        role: "admin" as const,
        siteAdmin: name === "owner",
        passwordHash: "",
        email: name + "@example.test",
        phone: name === "owner" ? shared : null,
        smsConsentAt: new Date(Date.now() - 10000),
      })),
    )
    .returning();
  await db.insert(s.ownerBinding).values({ orgId: org.id, ownerId: user.id });
  const session: Session = { org, user: { ...user, role: "admin" }, siteAdmin: true, home: null, hidden: [] };
  const denied: Session = { ...session, user: { ...outsider, role: "admin" }, siteAdmin: false };
  const [vendor] = await db
    .insert(s.vendors)
    .values({ orgId: org.id, name: "Test HVAC", trades: ["HVAC"], phone: shared, smsConsentAt: new Date() })
    .returning();
  const [order] = await db
    .insert(s.workOrders)
    .values({
      orgId: org.id,
      number: 56,
      title: "AC not cooling",
      category: "HVAC",
      vendorId: vendor.id,
      createdById: user.id,
      source: "staff",
      nte: 500,
      vendorStatus: "sent",
    })
    .returning();
  const queue = () => operations(db, session);
  const current = async () => (await queue()).jobs.find((j) => j.id === order.id)!;
  const inbound = async (Body: string, From = shared) => {
    const msg = { MessageSid: randomUUID(), From, Body };
    const count = deliveries.length;
    assert.equal(await receiveText(msg, base), null);
    assert.equal(await receiveText(msg, base), null);
    assert.equal(deliveries.length, count);
    return (await queue()).unmatched[0];
  };
  const attach = async (body: string) => {
    const msg = await inbound(body);
    assert.equal(msg.candidates[0].number, 56);
    assert.ok((await resolveContractor(db, session, msg.id, "attach", order.id)).notice);
    return current();
  };
  const preview = async (role: Coordinator, custom?: string) => {
    const j = await current(),
      count = deliveries.length;
    const route = j.routes.find((v) => v.role === role && v.channel === "sms")!;
    const result = await operate(db, session, j.id, j.revision, {
      mode: "preview",
      stamp: j.stamp,
      role,
      routeId: route.id,
      recipient: route.recipient,
      subject: "",
      body: custom ?? j.advice[role].message,
    });
    assert.ok(result.notice, result.error);
    const saved = await current();
    const action = { mode: "approve", token: saved.draft!.token, approved: true };
    assert.ok((await operate(db, session, j.id, saved.revision, { ...action, approved: false })).error);
    assert.ok((await operate(db, denied, j.id, saved.revision, action)).error);
    assert.equal(deliveries.length, count);
    return { action, saved };
  };
  const send = async (role: Coordinator, custom?: string) => {
    const { action, saved } = await preview(role, custom);
    const n = deliveries.length;
    const result = await operate(db, session, saved.id, saved.revision, action);
    assert.ok(result.notice, result.error);
    assert.ok((await operate(db, session, saved.id, saved.revision, action)).error);
    assert.equal(deliveries.length, n + 1);
    assert.deepEqual(deliveries.at(-1), { phone: saved.draft!.route.recipient, text: saved.draft!.text });
    return saved.draft!.body;
  };
  await t.test(
    "each of the four separate previews needs its own approval, including both completion drafts",
    async () => {
      const first = await attach(offer);
      assert.equal(first.reply?.insight.timing, "tomorrow 10 AM");
      const reply = await send("vendor");
      assert.match(reply, /10 AM/);
      assert.doesNotMatch(reply, /which day/i);
      const quote = await attach(estimate);
      assert.match(quote.advice.vendor.reason, /685.+over.+500/);
      assert.match(quote.conversation.variance!, /185/);
      const question = await send("vendor");
      assert.match(question, /\$125/);
      assert.doesNotMatch(question, /500|185/);
      const mismatch = await inbound(completion);
      assert.equal(mismatch.reference, 81);
      assert.ok((await resolveContractor(db, session, mismatch.id, "attach", order.id)).error);
      assert.ok((await resolveContractor(db, session, mismatch.id, "attach", order.id, "81")).error);
      assert.ok((await resolveContractor(db, session, mismatch.id, "attach", order.id, "56")).notice);
      assert.equal((await current()).conversation.reported, true);
      const manager = await send("facilities");
      assert.match(manager, /cooling/);
      assert.doesNotMatch(manager, /invoice|\$/);
      assert.ok((await current()).conversation.contacted.facilities);
      assert.match(await send("vendor"), /invoice/);
      assert.equal(deliveries.length, 4);
    },
  );
  await t.test(
    "shared phone requires explicit role confirmation, stops drafting, keeps invoice and closure separate",
    async () => {
      const pending = await inbound(confirmation);
      assert.equal(pending.verification, "verified");
      assert.equal(pending.facilities[0]?.id, order.id);
      assert.equal(pending.candidates[0]?.id, order.id);
      assert.equal((await current()).conversation.verified, false);
      assert.ok((await resolveContractor(db, denied, pending.id, "facilities", order.id)).error);
      assert.ok((await resolveContractor(db, session, pending.id, "facilities", randomUUID())).error);
      assert.ok((await resolveContractor(db, session, pending.id, "facilities", order.id)).notice);
      assert.ok((await resolveContractor(db, session, pending.id, "facilities", order.id)).error);
      const j = await current();
      assert.equal(j.reply?.verification, "verified");
      assert.equal(j.conversation.canReview, true);
      assert.equal(j.conversation.estimate, "$685");
      assert.equal(j.conversation.fee, "$125");
      assert.equal(j.invoice, false);
      assert.equal(j.advice.facilities.message, "");
      assert.equal(j.advice.vendor.message, "");
      assert.ok((await resolveContractor(db, session, j.reply!.id, "review", j.id)).notice);
      assert.equal((await current()).conversation.verified, true);
      const [wo] = await db.select().from(s.workOrders);
      assert.deepEqual(
        [wo.status, wo.invoiceCents, wo.completedAt, wo.scheduledFor, wo.nte],
        ["open", null, null, null, 500],
      );
      assert.equal(await db.$count(s.workOrders), 1);
      assert.equal(await db.$count(s.smsMessages), 8);
      assert.equal(await db.$count(s.workOrderEvents), 4);
      const [logged] = await db.select().from(s.smsMessages).where(eq(s.smsMessages.body, confirmation));
      assert.equal(logged.vendorId, null);
      assert.equal(logged.userId, user.id);
      assert.equal(deliveries.length, 4);
    },
  );
  await t.test(
    "earlier attached shared-phone verification can be corrected without resending or duplicating it",
    async () => {
      const j = await current();
      await db
        .update(s.contractorReplies)
        .set({ verification: null, facilityCandidates: null, vendorId: vendor.id, sender: "Test HVAC" })
        .where(eq(s.contractorReplies.id, j.reply!.id));
      const legacy = await current();
      assert.equal(legacy.reply?.recover, "verified");
      assert.equal(legacy.conversation.verified, false);
      assert.ok((await resolveContractor(db, session, j.reply!.id, "facilities", order.id)).notice);
      assert.equal((await current()).conversation.verified, true);
      assert.equal(await db.$count(s.smsMessages), 8);
      assert.equal(deliveries.length, 4);
    },
  );
  await t.test("a late invoice acknowledgement does not restart the conversation", async () => {
    const attached = await attach("WO #56. Invoice attached.");
    assert.equal(attached.conversation.verified, true);
    assert.equal(attached.advice.vendor.message, "");
    assert.equal(attached.invoice, false);
    assert.equal(deliveries.length, 4);
  });
  await t.test("a held lobby AC confirmation can be matched privately without another SMS", async () => {
    const body = "As facilities: I verified the lobby AC is cooling normally now. Everything is working properly.";
    const pending = await inbound(body);
    assert.equal(pending.verification, "verified");
    assert.equal(pending.facilities[0]?.userId, user.id);
    assert.equal(pending.candidates[0]?.id, order.id);
    const replies = s.contractorReplies;
    const target = eq(replies.id, pending.id);
    const [saved] = await db.select().from(replies).where(target);
    const options = async () => (await queue()).unmatched.find((m) => m.id === pending.id)!.facilities;
    const match = (actor = session) => resolveContractor(db, actor, pending.id, "facilities", order.id);

    // A lookup that ran and found no eligible recipient stays empty.
    await db.update(replies).set({ facilityCandidates: [] }).where(target);
    assert.deepEqual(await options(), []);
    assert.ok((await match()).error);

    // The previous parser skipped this lookup. Recheck the request as of
    // receipt, within the original candidate list and with current consent.
    await db.update(replies).set({ insight: localInsight(body), receivedAt: new Date(0) }).where(target);
    assert.deepEqual(await options(), []);
    assert.ok((await match()).error);
    const otherOrg = saved.candidates.map((c) => ({ ...c, orgId: randomUUID() }));
    await db.update(replies).set({ receivedAt: saved.receivedAt, candidates: otherOrg }).where(target);
    assert.deepEqual(await options(), []);
    assert.ok((await match()).error);
    await db.update(replies).set({ candidates: saved.candidates, body: confirmation }).where(target);
    assert.deepEqual(await options(), []);
    await db.update(replies).set({ body }).where(target);
    assert.deepEqual(await options(), pending.facilities);
    assert.ok((await match(denied)).error);
    await db.update(s.users).set({ smsConsentAt: null }).where(eq(s.users.id, user.id));
    assert.ok((await match()).error);
    await db.update(s.users).set({ smsConsentAt: user.smsConsentAt }).where(eq(s.users.id, user.id));
    assert.ok((await match()).notice);
    assert.ok((await match()).error);
    const logged = await db.select().from(s.smsMessages).where(eq(s.smsMessages.body, body));
    assert.equal(logged.length, 1);
    assert.equal(logged[0].userId, user.id);
    assert.equal(logged[0].vendorId, null);
    assert.equal(logged[0].workOrderId, order.id);
    assert.equal((await current()).conversation.verified, true);
    const [wo] = await db.select().from(s.workOrders);
    assert.deepEqual([wo.status, wo.completedAt, wo.nte], ["open", null, 500]);
    assert.equal(deliveries.length, 4);
  });
  await t.test(
    "a distinct reporter can confirm after an approved prompt, including a correction, without a new ticket or SMS",
    async () => {
      await db.update(s.users).set({ phone: separate }).where(eq(s.users.id, user.id));
      await send(
        "facilities",
        "Work order #56. The contractor reports completion. Can you confirm the issue is resolved or describe what is still wrong?",
      );
      assert.equal(await inbound(confirmation, separate), undefined);
      assert.ok((await current()).conversation.verified);
      assert.equal(await inbound("The AC is still not working.", separate), undefined);
      assert.ok((await current()).conversation.unresolved);
      assert.equal((await current()).conversation.verified, false);
      assert.equal(await db.$count(s.workOrders), 1);
      assert.equal(deliveries.length, 5);
      const other = await inbound(confirmation, shared);
      assert.equal(other?.facilities?.length ?? 0, 0);
      assert.equal((await current()).conversation.verified, false);
      assert.equal(deliveries.length, 5);
    },
  );
});
