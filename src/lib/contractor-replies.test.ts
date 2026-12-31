import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { POST } from "@/app/integrations/twilio/inbound/route";
import type { Session } from "./auth";
import { addDays, todayIn } from "./dates";
import { orgData } from "./backup";
import { replyCount, resolveContractor } from "./contractor-replies";
import { receiveText } from "./inbox";
import { operate, operations, type Job } from "./owner-operations";

test("simulated contractor texts, private triage and owner-approved delivery", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const prior = cache.__stewardDb,
    env = process.env;
  t.after(async () => {
    process.env = env;
    cache.__stewardDb = prior;
    await pg.close();
  });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });
  const base = "https://steward.test",
    phone = "+12125550121",
    from = "+12125550123",
    secret = "fixture";
  process.env = {
    ...env,
    APP_URL: base,
    ANTHROPIC_API_KEY: "",
    EMAIL_FROM: "",
    RESEND_API_KEY: "",
    TWILIO_ACCOUNT_SID: "test",
    TWILIO_AUTH_TOKEN: secret,
    TWILIO_PHONE_NUMBER: from,
    TWILIO_API_BASE: base,
  };
  const network = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, base + "/2010-04-01/Accounts/test/Messages.json");
    assert.equal(init.method, "POST");
    return Response.json({ sid: "mock" }, { status: 201 });
  });
  const {
    organizations,
    users,
    ownerBinding,
    vendors,
    workOrders: w,
    workOrderEvents: events,
    contractorReplies: r,
    smsMessages: s,
    ownerRecords,
  } = schema;
  const [home, bakery, other] = await db
    .insert(organizations)
    .values([
      { name: "Home", slug: "home" },
      { name: "Bakery", slug: "bakery", smsName: "Bakery" },
      { name: "School", slug: "school" },
    ])
    .returning();
  const [owner, admin] = await db
    .insert(users)
    .values([
      {
        orgId: home.id,
        name: "Owner",
        role: "admin",
        siteAdmin: true,
        passwordHash: "",
        email: "owner@example.org",
      },
      {
        orgId: bakery.id,
        name: "Manager",
        role: "admin",
        siteAdmin: false,
        passwordHash: "",
        email: "baker@example.org",
      },
    ])
    .returning();
  await db.insert(ownerBinding).values({ ownerId: owner.id, orgId: home.id });
  const session: Session = {
    user: { ...owner, role: "admin" },
    org: home,
    home: null,
    siteAdmin: true,
    hidden: [],
  };
  const client: Session = {
    user: { ...admin, role: "admin" },
    org: bakery,
    home: null,
    siteAdmin: false,
    hidden: [],
  };
  const [vendor, second] = await db
    .insert(vendors)
    .values(
      [bakery, other].map((org) => ({
        orgId: org.id,
        name: "Cooling",
        trades: ["Kitchen"],
        phone,
        smsConsentAt: new Date(),
      })),
    )
    .returning();
  const order = {
    id: randomUUID(),
    orgId: bakery.id,
    number: 81,
    title: "Cooler warming up",
    vendorId: vendor.id,
    priority: "urgent" as const,
    nte: 500,
    category: "Kitchen",
    createdById: admin.id,
  };
  const another = {
    ...order,
    id: randomUUID(),
    orgId: other.id,
    number: 82,
    title: "Display case",
    vendorId: second.id,
    createdById: null,
  };
  const jobs = async () => operations(db, session);
  const current = async () => (await jobs()).jobs.find((j) => j.id === order.id)!;
  const inbound = async (Body: string, MessageSid = randomUUID() as string, From = phone) => {
    assert.equal(await receiveText({ Body, From, MessageSid }, base), null);
  };
  async function webhook(body: string, id: string, valid = true) {
    const url = base + "/integrations/twilio/inbound";
    const params: Record<string, string> = { From: phone, To: from, Body: body, MessageSid: id, NumMedia: "0" };
    const signature = createHmac("sha1", secret)
      .update(
        url +
          Object.keys(params)
            .sort()
            .map((k) => k + params[k])
            .join(""),
      )
      .digest("base64");
    const response = await POST(
      new Request(url, {
        method: "POST",
        body: new URLSearchParams(params),
        headers: { "x-twilio-signature": valid ? signature : "invalid" },
      }),
    );
    assert.equal(response.status, valid ? 200 : 403);
    assert.doesNotMatch(await response.text(), /<Message>/);
  }
  const change = (job: Job, action: unknown) => operate(db, session, job.id, job.revision, action);
  const preview = async (job: Job) => {
    const route = job.routes.find((v) => v.id === (job.reply?.routeId ?? vendor.id + ":sms"))!;
    const result = await change(job, {
      mode: "preview",
      role: "vendor",
      stamp: job.stamp,
      routeId: route.id,
      recipient: route.recipient,
      body: job.advice.vendor.message,
      subject: "",
    });
    assert.ok(result.notice, result.error);
    const saved = await current();
    assert.equal(saved.draft?.state, "review");
    return { saved, approval: { mode: "approve", token: saved.draft!.token, approved: true } };
  };
  t.beforeEach(async () => {
    network.mock.resetCalls();
    await db.delete(r);
    await db.delete(s);
    await db.delete(ownerRecords);
    await db.delete(w);
    await db.update(vendors).set({ smsConsentAt: new Date(), phone });
    await db.insert(w).values(order);
  });
  await t.test(
    "simulated signed intake leaves Waiting, records $125 as a proposal, then flags $685 without sending",
    async () => {
      const first = await current();
      await change(first, { mode: "follow", minutes: 15, stamp: first.stamp });
      assert.ok((await current()).waiting);
      const text =
        "I can be there around 11. It's $125 for the service call. I'll let you know what needs replacing once I get there.";
      await webhook(text, "SM01", false);
      assert.equal(await db.$count(r), 0);
      await Promise.all([webhook(text, "SM01"), webhook(text, "SM01")]);
      await webhook(text, "SM01");
      assert.equal(await db.$count(r), 1);
      assert.equal(await db.$count(s), 1);
      assert.equal(await db.$count(events), 1);
      const j = await current();
      assert.equal(j.waiting, false);
      assert.equal(j.reply?.routeId, vendor.id + ":sms");
      assert.equal(j.reply?.insight.timing, "11");
      assert.equal(j.reply?.insight.amounts[0].cents, 12500);
      assert.match(j.advice.vendor.message, /AM or PM/);
      assert.equal(await replyCount(db, session), 1);
      assert.equal(await replyCount(db, client), 0);
      const { saved, approval } = await preview(j);
      await inbound(
        "Bad condenser fan motor. $685 total including the service call. I have the part on my truck.",
      );
      const revised = await current();
      assert.equal(revised.previousReplies.length, 1);
      assert.match(revised.advice.vendor.reason, /685.+over.+500/);
      assert.doesNotMatch(revised.advice.facilities.message, /685|500/);
      assert.ok(revised.stale);
      assert.ok((await change(saved, approval)).error);
      assert.ok((await resolveContractor(db, session, j.reply!.id, "review", j.id)).error);
      assert.equal(await replyCount(db, session), 2);
      assert.equal(network.mock.callCount(), 0);
      const [unchanged] = await db.select().from(w);
      assert.equal(unchanged.status, "open");
      assert.equal(unchanged.vendorStatus, null);
      assert.equal(unchanged.scheduledFor, null);
      assert.equal(unchanged.nte, 500);
      assert.equal(unchanged.invoiceCents, null);
      assert.ok((await resolveContractor(db, session, revised.reply!.id, "review", j.id)).notice);
      assert.equal(await replyCount(db, session), 0);
      assert.equal(network.mock.callCount(), 0);
    },
  );
  await t.test("#57 keeps the ETA and itemization after review, until a new dispatch", async () => {
    const scheduledFor = addDays(todayIn(home.timezone), 1) + "T10:00";
    await db.update(w).set({ number: 57, title: "Lobby AC", category: "HVAC", vendorStatus: "sent", scheduledFor });
    const review = async () => {
      const j = await current();
      assert.ok((await resolveContractor(db, session, j.reply!.id, "review", j.id)).notice);
      assert.equal(await replyCount(db, session), 0);
      const refreshed = await current();
      assert.equal(refreshed.reply?.unread, false);
      assert.equal(refreshed.conversation.hasContext, true);
      assert.deepEqual(refreshed.advice, j.advice);
      return refreshed;
    };
    await inbound("I can be there today at 10 AM. Service call is $125.");
    await inbound("My last job ran long. I’m running 45 minutes late.");
    await inbound("I’m on my way. ETA is 10:45 AM.");
    const eta = await review();
    assert.match(eta.advice.vendor.message, /10:45 AM/);
    assert.match(eta.advice.facilities.message, /10:45 AM/);
    assert.equal(eta.conversation.contacted.vendor, false);
    const { saved, approval } = await preview(eta);
    assert.ok((await change(saved, approval)).notice);
    assert.equal((await current()).conversation.contacted.vendor, true);
    assert.equal((await current()).conversation.contacted.facilities, false);
    await inbound("The blower motor failed. My estimate is $825 total to replace it. Should I go ahead?");
    const quote = await review();
    assert.equal(quote.conversation.contacted.vendor, false);
    assert.match(quote.advice.vendor.message, /includes the \$125 service call/);
    await inbound("The $825 total includes the $125 service call, $475 for parts and $225 for labor.");
    const estimate = await review();
    assert.match(estimate.advice.vendor.reason, /825.+over.+500.+325/);
    assert.doesNotMatch(estimate.advice.vendor.message, /\?|arrival window|break down/i);
    assert.equal(estimate.input.scheduledFor, scheduledFor);
    assert.equal(estimate.input.nte, 500);
    assert.equal(estimate.input.status, "open");
    assert.equal(network.mock.callCount(), 1);
    await db.update(w).set({ dispatchedAt: new Date(Date.now() + 60000) });
    const next = await current();
    assert.equal(next.conversation.hasContext, false);
    assert.equal(next.conversation.fee, null);
    assert.equal(next.conversation.estimate, null);
    assert.match(next.advice.vendor.message, /scheduled arrival window/);
  });
  await t.test("cross-client ambiguity stays private until attached once by the owner", async () => {
    await db.insert(w).values(another);
    await inbound("Available tomorrow. Private estimate $550.", "SM02");
    await inbound("Available tomorrow. Private estimate $550.", "SM02");
    const [pending] = (await jobs()).unmatched;
    assert.equal(pending.candidates.length, 2);
    assert.equal(await db.$count(s), 0);
    assert.equal(await db.$count(events), 0);
    assert.doesNotMatch(JSON.stringify(await orgData(bakery)), /Private estimate|contractor_replies/);
    assert.ok((await resolveContractor(db, client, pending.id, "attach", order.id)).error);
    assert.ok((await resolveContractor(db, session, pending.id, "attach", randomUUID())).error);
    const { saved, approval } = await preview(await current());
    assert.ok((await change(saved, approval)).error);
    const results = await Promise.all(
      [order, another].map((job) => resolveContractor(db, session, pending.id, "attach", job.id)),
    );
    assert.equal(results.filter((v) => v.notice).length, 1);
    assert.equal(await db.$count(events), 1);
    assert.equal(await db.$count(s), 1);
    const [attached] = await db.select().from(s);
    const [event] = await db.select().from(events);
    assert.equal(attached.orgId, event.orgId);
    assert.equal(attached.workOrderId, event.workOrderId);
    assert.equal((await jobs()).unmatched.length, 0);
    assert.equal(network.mock.callCount(), 0);
  });
  await t.test(
    "an explicit reference uses only that job and an approved SMS delivers exactly one reviewed copy",
    async () => {
      await db.insert(w).values(another);
      await inbound("#81 Done. Invoice to follow.");
      const job = await current();
      assert.equal(job.reply?.insight.kind, "completed");
      assert.equal((await db.select().from(w).where(eq(w.id, job.id)))[0].status, "open");
      assert.match(job.advice.vendor.message, /invoice/);
      const { saved, approval } = await preview(job);
      assert.equal(network.mock.callCount(), 0);
      assert.ok((await change(saved, { ...approval, approved: false })).error);
      assert.ok((await change(saved, { ...approval, body: "Go ahead." })).error);
      assert.ok((await operate(db, client, saved.id, saved.revision, approval)).error);
      assert.equal(network.mock.callCount(), 0);
      const responses = await Promise.all([change(saved, approval), change(saved, approval)]);
      assert.equal(responses.filter((v) => v.notice).length, 1);
      assert.equal(network.mock.callCount(), 1);
      const params = network.mock.calls[0].arguments[1]?.body as URLSearchParams;
      assert.equal(params.get("To"), phone);
      assert.equal(params.get("Body"), saved.draft?.text);
      assert.equal(await replyCount(db, session), 0);
      assert.ok((await current()).waiting);
      await inbound("#81 Running late. Can do tomorrow.");
      assert.ok(!(await current()).waiting);
      assert.equal(await replyCount(db, session), 1);
      assert.equal(network.mock.callCount(), 1);
    },
  );
  await t.test("unassigned inquiry is matched, a second reply during delivery remains unread", async () => {
    await db.update(w).set({ vendorId: null });
    await db.insert(s).values({
      orgId: bakery.id,
      workOrderId: order.id,
      direction: "out",
      phone: phone.slice(1),
      vendorId: vendor.id,
      body: "Inquiry",
      createdAt: new Date(Date.now() - 60000),
    });
    await inbound("Can come by Friday.");
    const { saved, approval } = await preview(await current());
    await operate(db, session, order.id, saved.revision, approval, async () => {
      await inbound("Correction, tomorrow.");
      return "sent";
    });
    const changed = await current();
    assert.equal(changed.reply?.body, "Correction, tomorrow.");
    assert.equal(changed.waiting, false);
    assert.equal(await replyCount(db, session), 1);
    assert.equal(await db.$count(w, eq(w.vendorId, vendor.id)), 0);
    assert.equal(network.mock.callCount(), 0);
  });
  await t.test("a stale manual match is refused and dismissing a text has no work order effects", async () => {
    await inbound("WO #9384 done.");
    const [pending] = (await jobs()).unmatched;
    await db.update(w).set({ status: "done" });
    assert.ok((await resolveContractor(db, session, pending.id, "attach", order.id)).error);
    assert.ok((await resolveContractor(db, session, pending.id, "dismiss")).notice);
    assert.equal(await db.$count(events), 0);
    assert.equal(await replyCount(db, session), 0);
    assert.equal(network.mock.callCount(), 0);
  });
  await t.test(
    "STOP prevents approval, and a text from a listed technician has no automatic response",
    async () => {
      const tech = "+12125550129";
      const [person] = await db
        .insert(schema.jobTechs)
        .values({
          orgId: bakery.id,
          workOrderId: order.id,
          vendorId: vendor.id,
          name: "Tech",
          phone: tech.slice(1),
          token: randomUUID(),
          createdAt: new Date(Date.now() - 60000),
        })
        .returning();
      await db
        .insert(schema.vendorContacts)
        .values({ vendorId: vendor.id, orgId: bakery.id, phone: tech, name: "Tech", textOkAt: new Date() });
      await inbound("On my way.", "SM8", tech);
      const j = await current();
      assert.equal(j.reply?.techId, person.id);
      assert.equal(j.reply?.routeId, "tech:" + person.id + ":sms");
      const { saved, approval } = await preview(j);
      await inbound("STOP", "SM9", tech);
      assert.equal((await current()).reply?.routeId, null);
      assert.ok((await change(saved, approval)).error);
      assert.equal(await db.$count(s, and(eq(s.direction, "out"), eq(s.phone, tech.slice(1)))), 0);
      assert.equal(await db.$count(r), 1);
      assert.equal(network.mock.callCount(), 0);
    },
  );
  await t.test(
    "an unknown phone with a job number is held privately and cannot trigger intake replies",
    async () => {
      await inbound("Job #81. I can be there by noon.", "SM-new", "+12125550130");
      const queue = await jobs();
      assert.equal(queue.unmatched.length, 1);
      assert.equal(queue.unmatched[0].candidates.length, 0);
      assert.equal(await db.$count(w), 1);
      assert.equal(await db.$count(s), 0);
      assert.equal(await db.$count(events), 0);
      assert.equal(network.mock.callCount(), 0);
    },
  );
});
