import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { recordOptOut, WELCOME_SMS } from "./sms";
import { saveVendorRecord } from "./vendor-welcome";

test("vendor consent is tied to one phone and each new welcome requires separate approval", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const prior = cache.__stewardDb,
    env = process.env;
  t.after(async () => {
    cache.__stewardDb = prior;
    process.env = env;
    await pg.close();
  });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });
  process.env = {
    ...env,
    TWILIO_API_BASE: "https://fixture.invalid",
    TWILIO_ACCOUNT_SID: "fixture",
    TWILIO_AUTH_TOKEN: "fixture",
    TWILIO_PHONE_NUMBER: "+12125550100",
  };
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://fixture.invalid/2010-04-01/Accounts/fixture/Messages.json");
    assert.ok(init.body instanceof URLSearchParams);
    assert.equal(init.body.get("Body"), WELCOME_SMS);
    sent.push(init.body.get("To")!);
    return Response.json({ sid: "fixture" }, { status: 201 });
  });
  const [org, other] = await db
    .insert(schema.organizations)
    .values([
      { name: "Test", slug: "test" },
      { name: "Other", slug: "other" },
    ])
    .returning();
  const [user] = await db
    .insert(schema.users)
    .values({
      orgId: org.id,
      name: "Editor",
      role: "admin",
      email: "user@example.test",
      passwordHash: "",
    })
    .returning();
  const first = "+12125550101",
    second = "+12125550102";
  const approval = (number: string) => {
    const fd = new FormData();
    fd.set("vendorOrg", org.id);
    fd.set("welcomeAttempt", randomUUID());
    fd.set("smsConsent", "on");
    fd.set("approveWelcome", number);
    fd.set("welcomeBody", WELCOME_SMS);
    return fd;
  };
  const save = (id: string | null, phone: string, fd: FormData, orgId = org.id) =>
    saveVendorRecord(
      db,
      orgId,
      user.id,
      id,
      {
        name: "Test HVAC",
        trades: ["HVAC"],
        phone,
        active: true,
        preferred: false,
        siteIds: [],
        contactName: null,
        email: null,
        address: null,
        notes: null,
      },
      fd,
    );
  const vendor = async () => (await db.select().from(schema.vendors))[0];

  const unchecked = approval(first);
  unchecked.delete("approveWelcome");
  assert.ok((await save(null, first, unchecked)).error);
  const edited = approval(first);
  edited.set("welcomeBody", "Unreviewed message");
  assert.ok((await save(null, first, edited)).error);
  assert.ok((await save(null, first, approval(second))).error);
  assert.ok((await save(null, first, approval(first), other.id)).error);
  assert.equal(await db.$count(schema.vendors), 0);
  assert.deepEqual(sent, []);

  const approved = approval(first);
  const created = await Promise.all([save(null, first, approved), save(null, first, approved)]);
  assert.equal(created.filter((r) => r.saved).length, 1);
  assert.equal(await db.$count(schema.vendors), 1);
  const { id, smsConsentAt } = await vendor();
  assert.ok(smsConsentAt);
  assert.ok((await save(id, "(212) 555-0101", unchecked)).saved);
  assert.deepEqual((await vendor()).smsConsentAt, smsConsentAt);
  assert.ok((await save(id, second, unchecked)).error);
  assert.ok((await save(id, second, approval(first))).error);
  assert.ok((await save(id, second, approval(second), other.id)).error);
  assert.deepEqual(sent, [first]);

  const change = approval(second);
  await Promise.all([save(id, second, change), save(id, second, change)]);
  assert.deepEqual(sent, [first, second]);
  assert.equal(await recordOptOut(second), 1);
  assert.ok((await save(id, second, change)).error);
  assert.ok((await save(id, second, unchecked)).error);
  assert.equal((await vendor()).smsConsentAt, null);
  assert.ok((await save(id, second, approval(second))).saved);
  const silent = new FormData();
  silent.set("vendorOrg", org.id);
  assert.ok((await save(id, first, silent)).saved);
  assert.equal((await vendor()).smsConsentAt, null);
  assert.deepEqual(sent, [first, second, second]);
});
