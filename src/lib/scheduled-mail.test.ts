import "./test-fixtures/enable-events";
import { automaticVendorSends } from "@/lib/vendor-switch";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { briefsIfDue, sendBrief } from "./brief";
import { approveDays, cleaningIfDue, nextMonday } from "./cleaning";
import { addDays } from "./dates";
import { sendDueReminders } from "./reminders";
import { scheduledMessages, type Scheduled } from "./scheduled";
import { editEmail, emailProblem, getEmailPreview, sendNow } from "./scheduled-mail";
import type { MailContent } from "./scheduled-store";

test("admin edits require readable single-line subjects, a body and exactly the protected links", () => {
  const original = { subject: "Mon", text: "First [link 1] and second [link 2]" };
  assert.equal(emailProblem({ subject: "Updated", text: "Start here [link 2]\nThen [link 1]" }, original), null);
  for (const text of [" ", "[link 1]", "[link 1] [link 1] [link 2]", "[link 1] [link 3]", original.text + "a".repeat(30000)])
    assert.ok(emailProblem({ ...original, text }, original));
  for (const subject of ["", "Alert\r\nBcc: test@example.org", "x".repeat(201), "[link 2]"])
    assert.ok(emailProblem({ ...original, subject }, original));
});

test("scheduled mail previews, edits and immediate sends agree with the automatic senders", async t => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const previous = cache.__stewardDb;
  const env = process.env;
  t.after(async () => {
    cache.__stewardDb = previous;
    process.env = env;
    await client.close();
  });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });

  const base = "https://test.invalid";
  const mail: (MailContent & { to: string[] })[] = [];
  const sms: { to: string; body: string }[] = [];
  const responses = new Map<string, number>();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "POST");
    if (url === "https://api.resend.com/emails") {
      assert.equal(typeof init.body, "string");
      const message = JSON.parse(String(init.body));
      mail.push(message);
      const status = responses.get(message.to[0]);
      if (status) return Response.json({ error: "mock refusal" }, { status });
    } else {
      assert.equal(url, base + "/2010-04-01/Accounts/ACfake/Messages.json");
      assert.ok(init.body instanceof URLSearchParams);
      sms.push({ to: init.body.get("To")!, body: init.body.get("Body")! });
    }
    return Response.json({ id: "mock-provider-id" }, { status: 201 });
  });
  process.env = {
    ...env, RESEND_API_KEY: "test", EMAIL_FROM: "app@example.org",
    TWILIO_API_BASE: base, TWILIO_ACCOUNT_SID: "ACfake", TWILIO_AUTH_TOKEN: "test", TWILIO_PHONE_NUMBER: "+12125550100",
  };

  // All five schedules come due on the same Monday, independent of the host clock.
  const today = "2027-01-04";
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(today + "T10:00:00Z") });
  const vendorId = randomUUID(), vendorPhone = "+12125550101", briefPhone = "+12125550102";
  const [org] = await db.insert(schema.organizations).values({
    name: "Test", slug: "test", smsName: "North", timezone: "UTC",
    brief: { on: true, hour: 7, phones: [briefPhone], emails: ["lead@example.org", "ops@example.org"] },
    cleaning: {
      feed: "mock", syncedAt: new Date().toISOString(), auto: true, vendorId, review: true,
      weekly: true, weekDay: 1, weekHour: 7, askDay: 1, askHour: 7,
    },
  }).returning();
  const [admin] = await db.insert(schema.users).values({
    orgId: org.id, name: "Admin", email: "admin@example.org", passwordHash: "", role: "admin",
  }).returning();
  await db.insert(schema.vendors).values({
    id: vendorId, orgId: org.id, name: "Vendor", phone: vendorPhone, smsConsentAt: new Date(),
    email: "vendor@example.org", listToken: "private-list-token",
  });
  await db.insert(schema.workOrders).values({
    orgId: org.id, vendorId, vendorStatus: "accepted", vendorToken: "private-job-token",
    number: 1042, title: "Repair AC", scheduledFor: addDays(today, 1), reminderDays: 1,
  });
  await db.insert(schema.cleaningDays).values({ orgId: org.id, day: today, token: "private-cleaning-token" });

  async function preview(kind: Scheduled["kind"]) {
    const item = (await scheduledMessages(org)).find(m => m.kind === kind);
    assert.ok(item?.email, "Missing email for " + kind);
    const id = item.email.id;
    const result = await getEmailPreview(org, id, base);
    assert.ok(result.ok, result.ok ? "" : result.error);
    assert.ok(result.original.subject && result.original.text && result.version);
    assert.doesNotMatch(JSON.stringify({ result, item }), /private-(?:list|job|cleaning)-token/);
    return { item, id, ...result };
  }
  async function personalize(kind: Scheduled["kind"], subject: string) {
    const before = await preview(kind);
    assert.equal(before.custom, null);
    const body = { subject, text: before.original.text + "\n\nMeet by the west entrance." };
    const saved = await editEmail(org, admin.id, before.id, base, before.version, body);
    assert.ok(saved.ok, JSON.stringify(saved));
    const after = await preview(kind);
    assert.deepEqual(after.custom, body);
    assert.notEqual(after.version, before.version);
    return { ...after, previous: before.version };
  }
  const now = (channel: "sms" | "email", id: string, expected: string | null) =>
    sendNow(org, admin.id, base, channel, id, expected);
  function sendText(item: Scheduled) {
    const text = item.sms;
    assert.ok(text);
    return now("sms", text.id, text.custom ?? text.previewBody ?? text.defaultBody);
  }

  await t.test("unknown IDs and unapproved daily and weekly lists cannot be sent", async () => {
    const unknown = "a".repeat(64);
    assert.equal((await getEmailPreview(org, unknown, base)).ok, false);
    assert.equal((await now("email", unknown, "stale")).ok, false);
    assert.equal((await now("sms", unknown, null)).ok, false);
    for (const kind of ["Cleaning list", "Week ahead"] as const) {
      const held = await preview(kind);
      assert.ok(held.item.hold);
      assert.equal((await now("email", held.id, held.version)).ok, false);
      if (kind === "Cleaning list") assert.equal((await sendText(held.item)).ok, false);
    }
    assert.equal(mail.length + sms.length, 0);
  });

  await t.test("stale edits and double clicks cannot duplicate a reminder or suppress its pending text", async () => {
    const first = await preview("Vendor reminder");
    const invalid = [
      { ...first.original, subject: "Reminder\nAnother line" },
      { ...first.original, text: first.original.text.replace("[link 1]", "") },
      { ...first.original, text: first.original.text + " [link 1]" },
    ];
    for (const body of invalid) {
      assert.equal((await editEmail(org, admin.id, first.id, base, first.version, body)).ok, false);
    }
    const reminder = await personalize("Vendor reminder", "Confirm access before arrival");
    assert.equal((await editEmail(org, admin.id, reminder.id, base, reminder.previous, null)).ok, false);
    assert.equal((await now("email", reminder.id, reminder.previous)).ok, false);
    assert.equal(mail.length + sms.length, 0);
    const send = () => now("email", reminder.id, reminder.version);
    const attempts = await Promise.all([send(), send()]);
    assert.ok(attempts.some(r => r.ok), JSON.stringify(attempts));
    assert.equal(mail.length, 1);
    assert.equal(sms.length, 0);
    assert.deepEqual(mail[0].to, ["vendor@example.org"]);
    assert.equal(mail[0].subject, "Confirm access before arrival");
    assert.match(mail[0].text, /Meet by the west entrance/);
    assert.ok(mail[0].text.includes(base + "/v/private-job-token"));
    const remaining = (await scheduledMessages(org)).find(m => m.kind === "Vendor reminder");
    assert.deepEqual(remaining?.via, ["Text"]);
    assert.equal(remaining?.email, undefined);
    await sendDueReminders(base, org.id);
    await sendDueReminders(base, org.id);
    assert.equal(mail.splice(0).length, 1);
    if (!automaticVendorSends) {
      assert.equal(sms.length, 0);
      assert.ok((await sendText(remaining)).ok);
    }
    assert.deepEqual(sms.splice(0).map(s => s.to), [vendorPhone]);
  });

  await t.test("an early text leaves the edited email for each brief recipient, and only for this day", async () => {
    const brief = await personalize("Morning brief", "Monday priorities");
    assert.ok(brief.item.sms);
    assert.equal((await now("sms", brief.item.sms.id, "old text")).ok, false);
    const sent = await sendText(brief.item);
    assert.ok(sent.ok, JSON.stringify(sent));
    assert.equal(mail.length, 0);
    await briefsIfDue(base);
    await briefsIfDue(base);
    assert.deepEqual(sms.splice(0).map(s => s.to), [briefPhone]);
    assert.deepEqual(mail.map(m => m.to[0]).sort(), ["lead@example.org", "ops@example.org"]);
    assert.ok(mail.splice(0).every(m => m.to.length === 1 && m.subject === "Monday priorities" && m.text.includes("Meet by the west entrance")));
    const tomorrow = addDays(today, 1);
    await sendBrief(org, base, new Date(tomorrow + "T08:00:00Z"), tomorrow);
    assert.equal(mail.length, 2);
    assert.ok(mail.splice(0).every(m => m.subject !== "Monday priorities" && !m.text.includes("Meet by the west entrance")));
    assert.deepEqual(sms.splice(0).map(s => s.to), [briefPhone]);
  });

  await t.test("review goes to admins, and only approved lists go to the vendor with working map links", async () => {
    const review = await personalize("Review notice", "Review next week");
    const sent = await now("email", review.id, review.version);
    assert.ok(sent.ok, JSON.stringify(sent));
    assert.deepEqual(mail.map(m => m.to), [[admin.email]]);
    assert.equal(mail.shift()?.subject, "Review next week");
    const monday = nextMonday(today);
    await approveDays(org.id, [today, ...Array.from({ length: 7 }, (_, i) => addDays(monday, i))]);
    await personalize("Cleaning list", "Monday cleaning");
    await personalize("Week ahead", "Plans for next week");
    assert.equal(mail.length + sms.length, 0);
    await cleaningIfDue(base);
    await cleaningIfDue(base);
    assert.deepEqual(mail.map(m => m.subject).sort(), ["Monday cleaning", "Plans for next week"]);
    assert.ok(mail.every(m => m.to.length === 1 && m.to[0] === "vendor@example.org"));
    const day = mail.find(m => m.subject === "Monday cleaning")!;
    assert.ok(day.text.includes(base + "/c/private-cleaning-token"));
    const week = mail.find(m => m.subject === "Plans for next week")!;
    const rows = await db.select().from(schema.cleaningDays);
    const tokens = rows.filter(r => r.day >= monday).map(r => r.token);
    assert.equal(tokens.length, 7);
    assert.ok(tokens.every(token => week.text.includes(base + "/c/" + token)));
    assert.deepEqual(sms.map(s => s.to), [vendorPhone]);
  });

  await t.test("a partial send retries just the refused address and never repeats an unconfirmed delivery", async () => {
    mail.splice(0);
    sms.splice(0);
    const trial = { ...org, brief: { on: true, emails: ["ok@example.org", "retry@example.org", "unknown@example.org"] } };
    const row = (await scheduledMessages(trial)).find(m => m.kind === "Morning brief");
    const id = row!.email!.id;
    const before = await getEmailPreview(trial, id, base);
    assert.ok(before.ok);
    responses.set("retry@example.org", 422);
    responses.set("unknown@example.org", 503);
    t.mock.method(console, "error", () => {});
    const first = await sendNow(trial, admin.id, base, "email", id, before.version);
    assert.ok(first.ok);
    assert.equal(mail.length, 3);
    responses.clear();
    const remaining = await getEmailPreview(trial, id, base);
    assert.ok(remaining.ok);
    assert.deepEqual(remaining.to, ["retry@example.org"]);
    assert.equal((await sendNow(trial, admin.id, base, "email", id, before.version)).ok, false);
    assert.equal((await sendNow(trial, admin.id, base, "email", id, remaining.version)).ok, true);
    assert.deepEqual(mail.slice(3).map(m => m.to), [["retry@example.org"]]);
    assert.equal((await sendNow(trial, admin.id, base, "email", id, remaining.version)).ok, false);
    assert.equal(mail.length, 4);
    assert.equal(sms.length, 0);
  });
});
