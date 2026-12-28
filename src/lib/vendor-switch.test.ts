import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { todayIn } from "./dates";
import { dispatchWorkOrder, matchVendors } from "./dispatch";
import { automaticVendorSends } from "./vendor-switch";
import { createWorkOrder, generateDueMaintenance } from "./work-orders";

test("trade matches and recurring vendors wait for a person to dispatch a work order", async t => {
  assert.equal(automaticVendorSends, false);
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const previous = cache.__stewardDb, env = process.env;
  t.after(async () => {
    cache.__stewardDb = previous;
    process.env = env;
    await pg.close();
  });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });

  const base = "https://test.invalid", email = "vendor@example.org", phone = "+12125550102";
  process.env = {
    ...env, RESEND_API_KEY: "test", EMAIL_FROM: "app@example.org",
    TWILIO_API_BASE: base, TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "test", TWILIO_PHONE_NUMBER: "+12125550100",
  };
  const mail: { to: string[]; text: string }[] = [], sms: URLSearchParams[] = [];
  const provider = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "POST");
    if (url === "https://api.resend.com/emails") mail.push(JSON.parse(String(init.body)));
    else {
      assert.equal(url, base + "/2010-04-01/Accounts/ACtest/Messages.json");
      assert.ok(init.body instanceof URLSearchParams);
      sms.push(init.body);
    }
    return Response.json({ id: "mock", sid: "SMmock" }, { status: 201 });
  });

  const [org] = await db.insert(schema.organizations).values({
    name: "Bakery", slug: "bakery", autoDispatch: true, defaultNte: 500,
  }).returning();
  const orgId = org.id;
  const [admin] = await db.insert(schema.users).values({
    orgId, name: "Owner", email: "owner@example.org", role: "admin", passwordHash: "",
  }).returning();
  const [vendor] = await db.insert(schema.vendors).values({
    orgId, name: "Service", email, phone, smsConsentAt: new Date(), preferred: true, trades: ["HVAC"],
  }).returning();
  const [task] = await db.insert(schema.pmTasks).values({
    orgId, vendorId: vendor.id, title: "Clean hood", intervalValue: 3, intervalUnit: "month",
    nextDueDate: todayIn(org.timezone), reminderDays: 2,
  }).returning();

  // Both existing automatic routes are eligible. Only the orders should be created.
  assert.equal((await matchVendors(orgId, "HVAC", null))[0].suggested, true);
  const repair = await createWorkOrder({
    orgId, source: "staff", createdById: admin.id, title: "Repair the cooler", category: "HVAC", base,
  });
  assert.equal(await generateDueMaintenance(org, base), 1);
  assert.equal(await generateDueMaintenance(org, base), 0);
  const opts = { base, userId: admin.id, nte: 250 };
  for (const blocked of [{ ...opts, auto: true }, { ...opts, userId: null }]) {
    assert.deepEqual(await dispatchWorkOrder(org, repair, vendor, blocked), { emailed: false, texted: false });
  }
  const orders = await db.select().from(schema.workOrders);
  assert.equal(orders.length, 2);
  assert.ok(orders.every(row => !row.vendorId && !row.vendorToken && !row.vendorStatus && !row.dispatchedAt));
  assert.equal(orders.find(row => row.pmTaskId === task.id)?.reminderDays, 2);
  assert.equal(provider.mock.callCount(), 0);
  const history = () => db.select().from(schema.workOrderEvents).where(eq(schema.workOrderEvents.type, "vendor"));
  assert.deepEqual(await history(), []);

  assert.deepEqual(await dispatchWorkOrder(org, repair, vendor, opts), { emailed: true, texted: true });
  const [sent] = await db.select().from(schema.workOrders).where(eq(schema.workOrders.id, repair.id));
  assert.equal(sent.vendorId, vendor.id);
  assert.equal(sent.vendorStatus, "sent");
  assert.equal(sent.nte, 250);
  assert.ok(sent.vendorToken && sent.dispatchedAt);
  const link = base + "/v/" + sent.vendorToken;
  assert.equal(provider.mock.callCount(), 2);
  assert.deepEqual(mail[0].to, [email]);
  assert.ok(mail[0].text.includes(link));
  assert.equal(sms[0].get("To"), phone);
  assert.ok(sms[0].get("Body")?.includes(link));
  assert.deepEqual((await history()).map(row => [row.workOrderId, row.userId]), [[repair.id, admin.id]]);
  assert.deepEqual(await db.select().from(schema.pmTasks), [task]);
});
