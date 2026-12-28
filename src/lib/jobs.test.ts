import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { problemText, shouldAlert } from "./job-rules";
import { checkQuietJobs, jobsToCheck, recordJob, runJob } from "./jobs";
import { orgAdmins } from "./notify";

const at = (minutes: number) => new Date(Date.parse("2027-01-04T10:00:00Z") + minutes * 60_000);

test("private links are taken out of what is emailed and stored", () => {
  assert.equal(problemText(["Couldn't read https://calendar.example/private-abc123/basic.ics today", "webcal://x.example/secret"]), "Couldn't read (link) today\n(link)");
  assert.equal(problemText(Array(12).fill("x")).split("\n").at(-1), "and 2 more");
});

test("jobs that retry get time to recover, one-time sends don't", () => {
  const retry = { patience: 180 }, once = { patience: 0, once: true };
  assert.equal(shouldAlert(retry, undefined, "a", at(0)), false);
  assert.equal(shouldAlert(retry, { failingSince: at(0), lastError: "a", alertedAt: null }, "a", at(180)), true);
  assert.equal(shouldAlert(retry, { failingSince: at(0), lastError: "a", alertedAt: at(180) }, "b", at(200)), false);
  assert.equal(shouldAlert(retry, { failingSince: at(0), lastError: "a", alertedAt: at(180) }, "a", at(180 + 1440)), true);
  assert.equal(shouldAlert(once, undefined, "a", at(0)), true);
  assert.equal(shouldAlert(once, { failingSince: at(0), lastError: "a", alertedAt: at(0) }, "a", at(10)), false);
  assert.equal(shouldAlert(once, { failingSince: at(0), lastError: "a", alertedAt: at(0) }, "b", at(10)), true);
});

test("a failing job emails the site administrator once, then says when it works again", async (t) => {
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
  process.env = { ...env, RESEND_API_KEY: "test", EMAIL_FROM: "app@example.org", APP_URL: "https://test.invalid", SITE_ADMIN_EMAIL: "" };
  await migrate(db, { migrationsFolder: "drizzle" });
  const [home, bakery] = await db.insert(schema.organizations).values([{ name: "Home", slug: "home" }, { name: "Bakery", slug: "bakery" }]).returning();
  const person = { passwordHash: "x" };
  await db.insert(schema.users).values([
    { ...person, orgId: home.id, name: "Owner", email: "owner@example.org", role: "admin", siteAdmin: true },
    { ...person, orgId: home.id, name: "Second", email: "second@example.org", role: "admin" },
    { ...person, orgId: bakery.id, name: "Manager", email: "manager@example.org", role: "client" },
  ]);
  let up = true;
  const mail: { to: string[]; subject: string; text: string }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    if (!up) return Response.json({}, { status: 500 });
    mail.push(JSON.parse(String(init.body)));
    return Response.json({ id: "x" });
  });
  t.mock.method(console, "error", () => {});

  // email is down when it first fails: nothing is marked as told, so the next run tells
  up = false;
  await recordJob("backup", ["Bakery: disk full"], at(0));
  up = true;
  await recordJob("backup", ["Bakery: disk full"], at(60));
  await recordJob("backup", ["Bakery: disk full"], at(120));
  assert.equal(mail.length, 1);
  assert.deepEqual(mail[0].to, ["owner@example.org"]);
  assert.match(mail[0].text, /disk full/);
  assert.deepEqual(await jobsToCheck(), ["Nightly copy of records"]);
  await recordJob("backup", [], at(180));
  await recordJob("backup", [], at(240));
  assert.equal(mail.length, 2);
  assert.match(mail[1].subject, /Working again/);
  assert.deepEqual(await jobsToCheck(), []);

  // a crash is recorded, not lost
  await runJob("thermostats", async () => {
    throw new Error("broke");
  });
  const [row] = await db.select().from(schema.jobRuns).where(eq(schema.jobRuns.job, "thermostats"));
  assert.equal(row.lastError, "broke");

  // a job that stops running is noticed, and its last real run isn't overwritten
  await db.delete(schema.jobRuns);
  await recordJob("backup", [], at(0));
  mail.length = 0;
  await checkQuietJobs(at(100), at(0));
  assert.ok(!mail.some((m) => /Nightly copy of records/.test(m.subject)));
  await checkQuietJobs(at(200), at(0));
  assert.ok(mail.some((m) => /Nightly copy of records/.test(m.subject)));
  const [quiet] = await db.select().from(schema.jobRuns).where(eq(schema.jobRuns.job, "backup"));
  assert.equal(+quiet.lastRunAt!, +at(0));

  // a client with no admin of its own: its news reaches whoever runs the site, and never the client's login
  assert.deepEqual((await orgAdmins(bakery.id)).map((a) => a.email), ["owner@example.org"]);
  assert.deepEqual((await orgAdmins(home.id)).map((a) => a.email), ["owner@example.org", "second@example.org"]);
});
