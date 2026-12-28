import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { asanaAction, asanaPeople, suggestAsana } from "@/app/actions/asana";
import { approveCleaning, disconnectCalendar, toggleCleaned } from "@/app/actions/cleaning";
import { reviewMail } from "@/app/actions/event-mail";
import { saveManualEvent, updateEvent } from "@/app/actions/events";
import { updateRequester } from "@/app/actions/requester";
import { GET as eventFile } from "@/app/(app)/events/[id]/files/[name]/route";
import { GET as cleaningMap } from "@/app/c/[token]/map/[name]/route";
import { api } from "./asana-api";
import { refreshAsana, syncAsana } from "./asana-sync";
import { cleaningIfDue, sendDay, sendReview, sendWeek, syncCalendar } from "./cleaning";
import { assign } from "./director";
import { eventAlerts } from "./event-alerts";
import { snapshot } from "./event-plans";
import { eventsEnabled, eventsPausedMessage } from "./events-switch";
import { billsAddress, eventsAddress, takeEmail } from "./inbound";
import { receiveText } from "./inbox";
import { jobFor } from "./job-rules";
import { jobStatuses, runJob } from "./jobs";
import { myDay } from "./my-day";
import { scheduledMessages } from "./scheduled";
import { getEmailPreview, sendNow } from "./scheduled-mail";
import { emailSlot } from "./scheduled-outbox";
import { teamLink } from "./vendor-team";
import { automaticVendorSends } from "./vendor-switch";

test("stale event, Asana and cleaning forms and file links cannot bypass the pause", async () => {
  assert.equal(eventsEnabled, false);
  const fd = new FormData(), id = randomUUID(), token = "old-cleaning-token-12345";
  for (const result of [
    await asanaAction("disconnect", undefined, fd),
    await reviewMail(id, undefined, fd),
    await saveManualEvent(null, undefined, fd),
    await updateEvent(id, "old", "add", undefined, fd),
    await updateRequester(id, "send", undefined, fd),
    await disconnectCalendar(undefined),
    await approveCleaning("2027-01-04", 7, undefined),
    await toggleCleaned(token, id, undefined),
  ]) assert.equal(result?.error, eventsPausedMessage);
  assert.equal(await suggestAsana(id, "old"), null);
  assert.equal(await asanaPeople(), null);
  assert.equal(await teamLink("c", token), null);
  const request = new Request("https://test.invalid");
  assert.equal((await eventFile(request, { params: Promise.resolve({ id, name: "old.pdf" }) })).status, 404);
  assert.equal((await cleaningMap(request, { params: Promise.resolve({ token, name: "old.jpg" }) })).status, 404);
});

test("the global pause preserves existing records, ordinary work and billing while stopping event jobs and sends", async t => {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const before = cache.__stewardDb, env = process.env;
  t.after(async () => {
    cache.__stewardDb = before;
    process.env = env;
    await pg.close();
  });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });
  const base = "https://test.invalid", day = "2027-01-04", vendorId = randomUUID();
  const now = new Date(day + "T10:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: +now });
  process.env = {
    ...env, RESEND_API_BASE: base, RESEND_API_KEY: "test", EMAIL_FROM: "test@example.org",
    RESEND_WEBHOOK_SECRET: "test", INBOUND_EMAIL_DOMAIN: "example.org",
  };
  const network = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, base + "/emails/receiving/old-mail");
    return Response.json({ to: ["events-123456abcdef@example.org"], text: "Old forwarding rule" });
  });
  const [org] = await db.insert(schema.organizations).values({
    name: "Bakery", slug: "bakery", timezone: "UTC", eventsToken: "123456abcdef", billsToken: "abcdef123456",
    cleaning: { vendorId, feed: "stored", auto: true, weekly: true, review: true },
  }).returning();
  const orgId = org.id, phone = "+12125550102", email = "vendor@example.org";
  const [user] = await db.insert(schema.users).values({
    orgId, name: "Lead", role: "admin", email: "lead@example.org", passwordHash: "", phone, smsConsentAt: now,
  }).returning();
  await db.insert(schema.vendors).values({ id: vendorId, orgId, name: "Vendor", email });
  await db.insert(schema.workOrders).values({
    orgId, number: 1, title: "Clean the hood", assignedToId: user.id, vendorId,
    scheduledFor: "2027-01-05", vendorStatus: "accepted", reminderDays: 1,
  });
  const [event] = await db.insert(schema.calendarEvents).values({
    orgId, title: "Service", key: "event", startsAt: now, endsAt: new Date(+now + 3600000),
  }).returning();
  const [plan] = await db.insert(schema.eventPlans).values({ orgId, ...snapshot(event) }).returning();
  const [task] = await db.insert(schema.eventTasks).values({
    orgId, planId: plan.id, title: "Open rooms", assignedToId: user.id,
  }).returning();
  const [connection] = await db.insert(schema.asanaConnections).values({
    orgId, owner: user.id, secret: "stored", account: "user", actor: "1", workspace: "2", workspaceName: "Test",
    rules: { project: "3", assignee: "4", following: true, automatic: true, write: true },
  }).returning();

  for (const key of ["events", "asana", "cleaning", "calendar"] as const) {
    assert.equal(jobFor(key), undefined);
    const run = t.mock.fn(async () => {});
    await runJob(key, run);
    assert.equal(run.mock.callCount(), 0);
  }
  const jobs = await jobStatuses();
  assert.equal(jobs.some(row => row.job === "reminders"), automaticVendorSends);
  assert.ok(jobs.some(row => row.job === "brief"));
  assert.equal(await db.$count(schema.jobRuns), 0);
  assert.deepEqual(await eventAlerts(), []);
  assert.deepEqual(await refreshAsana(), []);
  assert.equal(await syncAsana(db, connection, "UTC"), eventsPausedMessage);
  await assert.rejects(api("stored").send("1", "comment", "test"), /paused/);
  assert.deepEqual(await syncCalendar(org, "BEGIN:VCALENDAR\nEND:VCALENDAR"), { ok: false, error: eventsPausedMessage });
  assert.deepEqual(await cleaningIfDue(base), { calendar: [], sending: [] });
  assert.deepEqual((await sendDay(org, day, base)).problems, [eventsPausedMessage]);
  assert.equal((await sendWeek(org, base)).problem, eventsPausedMessage);
  assert.equal((await sendReview(org, day, base)).problem, eventsPausedMessage);
  assert.deepEqual((await scheduledMessages(org)).map(m => m.kind), ["Vendor reminder"]);
  const stale = emailSlot(orgId, "day", day, [email], vendorId);
  assert.equal((await getEmailPreview(org, stale.id, base)).ok, false);
  assert.equal((await sendNow(org, user.id, base, "email", stale.id, "old")).ok, false);
  const work = await myDay(db, { orgId, userId: user.id, hidden: [], zone: "UTC", today: day, now });
  assert.deepEqual(work.map(w => w.title), ["Clean the hood"]);
  const reassignment = await assign(db, {
    org, user: { ...user, role: "admin" }, hidden: [], siteAdmin: true, home: null,
  }, { kind: "event", id: task.id, owner: randomUUID(), previous: user.id, shared: false });
  assert.equal(reassignment.error, eventsPausedMessage);

  assert.equal(await receiveText({ From: phone, Body: "EVabcdef12 doors open", MessageSid: "old" }, base), null);
  assert.equal(await db.$count(schema.smsMessages), 1);
  assert.equal(await db.$count(schema.workOrders), 1);
  assert.equal(await eventsAddress(org), null);
  assert.equal(await billsAddress(org), "bills-abcdef123456@example.org");
  assert.equal(network.mock.callCount(), 0);
  assert.deepEqual(await takeEmail("old-mail"), { kept: 0, reason: "events paused" });
  assert.equal(network.mock.callCount(), 1);
  assert.equal(await db.$count(schema.eventMessages), 0);
  assert.deepEqual(await db.select().from(schema.asanaConnections), [connection]);
  assert.deepEqual(await db.select().from(schema.eventTasks), [task]);
  assert.deepEqual(await db.select().from(schema.calendarEvents), [event]);
  assert.deepEqual(await db.select().from(schema.organizations), [org]);
});
