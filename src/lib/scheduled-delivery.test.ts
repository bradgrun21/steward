import "./test-fixtures/enable-events";
import { automaticVendorSends } from "@/lib/vendor-switch";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { sendBrief } from "./brief";
import { sendDay } from "./cleaning";
import { addDays, formatSchedule, todayIn } from "./dates";
import { sendReminder } from "./reminders";
import { scheduledMessages, type Scheduled } from "./scheduled";
import { validateScheduledEdit, writeScheduledEdit } from "./scheduled-edits";
import { reminderSms } from "./sms";
import { FOOTER } from "./sms-templates";

test("individual scheduled edits reach the right SMS and leave manual sends unchanged", async t => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  // Use the app's normal getDb() path without opening a disk or hosted database.
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const previousDb = cache.__stewardDb;
  const previousEnv = process.env;
  t.after(async () => {
    process.env = previousEnv;
    cache.__stewardDb = previousDb;
    await client.close();
  });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });

  const base = "https://test.invalid";
  const texts: { to: string; body: string }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, base + "/2010-04-01/Accounts/ACfake/Messages.json");
    assert.equal(init.method, "POST");
    assert.ok(init.body instanceof URLSearchParams);
    texts.push({ to: init.body.get("To")!, body: init.body.get("Body")! });
    return new Response("{}", { status: 201 });
  });
  process.env = {
    ...previousEnv, TWILIO_API_BASE: base, TWILIO_ACCOUNT_SID: "ACfake", TWILIO_AUTH_TOKEN: "test",
    TWILIO_PHONE_NUMBER: "+12125550100", RESEND_API_KEY: "", EMAIL_FROM: "",
  };

  const vendorId = randomUUID();
  const vendorPhone = "+12125550101", briefPhone = "+12125550102";
  const [org] = await db.insert(schema.organizations).values({
    name: "Test", slug: "test", smsName: "North", timezone: "UTC",
    brief: { on: true, phones: [briefPhone] },
    cleaning: { feed: "mock", auto: true, vendorId, review: false },
  }).returning();
  const [admin] = await db.insert(schema.users).values({
    orgId: org.id, name: "Admin", email: "admin@example.org", passwordHash: "", role: "admin",
  }).returning();
  const [vendor] = await db.insert(schema.vendors).values({
    id: vendorId, orgId: org.id, name: "Vendor", phone: vendorPhone, smsConsentAt: new Date(),
  }).returning();
  const visit = addDays(todayIn(org.timezone), 2);
  const [job] = await db.insert(schema.workOrders).values({
    orgId: org.id, vendorId, vendorStatus: "accepted", vendorToken: "private-token",
    number: 1042, title: "Repair AC", scheduledFor: visit, reminderDays: 1,
  }).returning();

  const schedule = await scheduledMessages(org);
  assert.ok(!JSON.stringify(schedule).includes("private-token"));
  async function edit(kind: Scheduled["kind"], body: string) {
    const item = schedule.find(m => m.kind === kind);
    assert.ok(item?.sms);
    assert.equal(item.sms.custom, null);
    const input = validateScheduledEdit(item.sms.id, item.sms.custom, body);
    assert.ok(input.ok);
    assert.deepEqual(await writeScheduledEdit(db, org.id, admin.id, schedule, input), { ok: true });
    return item.day;
  }
  await edit("Vendor reminder", "Meet at the west entrance.");
  const briefDay = await edit("Morning brief", "Review the auditorium setup.");
  const cleanDay = await edit("Cleaning list", "Start with the lobby.");
  const refreshed = await scheduledMessages(org);
  assert.equal(refreshed.find(m => m.kind === "Vendor reminder")?.sms?.custom, "Meet at the west entrance.");
  assert.equal(refreshed.find(m => m.kind === "Morning brief")?.sms?.custom, "Review the auditorium setup.");
  assert.equal(refreshed.filter(m => m.kind === "Cleaning list" && m.sms?.custom).length, 1);
  assert.equal(texts.length, 0);

  await t.test("the reminder includes the job link, consent footer and correct vendor", async () => {
    if (automaticVendorSends) {
      assert.ok(await sendReminder(org, job, vendor, base));
    } else {
      assert.equal(await sendReminder(org, job, vendor, base), false);
      assert.equal(texts.length, 0);
      const row = refreshed.find(m => m.kind === "Vendor reminder");
      assert.ok(row?.sms);
      const { sendNow } = await import("./scheduled-mail");
      assert.ok((await sendNow(org, admin.id, base, "sms", row.sms.id, row.sms.custom)).ok);
    }
    const sent = texts.shift()!;
    assert.equal(sent.to, vendorPhone);
    assert.match(sent.body, /^North: .*#1042 Meet at the west entrance\./);
    assert.ok(sent.body.includes(base + "/v/private-token"));
    assert.ok(sent.body.endsWith(FOOTER));
    assert.ok(!(await scheduledMessages(org)).some(m => m.kind === "Vendor reminder"));

    assert.ok(await sendReminder(org, job, vendor, base, admin.id));
    assert.equal(texts.shift()?.body, reminderSms(org, 1042, formatSchedule(visit), base + "/v/private-token"));
    assert.equal(await sendReminder(org, job, { ...vendor, smsConsentAt: null }, base), false);
    assert.equal(texts.length, 0);
  });

  await t.test("the next day's brief and a manual preview keep the live summary", async () => {
    const at = new Date(briefDay + "T08:00:00Z");
    assert.equal((await sendBrief(org, base, at, briefDay)).texted, 1);
    assert.deepEqual(texts.shift(), {
      to: briefPhone, body: "North: Morning brief. Review the auditorium setup. " + base + "/brief " + FOOTER,
    });
    assert.equal((await sendBrief(org, base, at)).texted, 1);
    assert.doesNotMatch(texts.shift()!.body, /auditorium setup/);
    const next = addDays(briefDay, 1);
    assert.equal((await sendBrief(org, base, new Date(next + "T08:00:00Z"), next)).texted, 1);
    assert.doesNotMatch(texts.shift()!.body, /auditorium setup/);
  });

  await t.test("the cleaning edit retains the correct private map link and applies to one day", async () => {
    assert.ok((await sendDay(org, cleanDay, base, true)).texted);
    const [row] = await db.select().from(schema.cleaningDays);
    assert.deepEqual(texts.shift(), {
      to: vendorPhone, body: "North: Start with the lobby. Map and list: " + base + "/c/" + row.token + " " + FOOTER,
    });
    assert.ok((await sendDay(org, cleanDay, base)).texted);
    assert.match(texts.shift()!.body, /^North: Cleaning list for /);
    assert.ok((await sendDay(org, addDays(cleanDay, 1), base, true)).texted);
    assert.match(texts.shift()!.body, /^North: Cleaning list for /);
    assert.equal(texts.length, 0);
  });
});
