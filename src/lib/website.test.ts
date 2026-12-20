import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { OPTIONS, POST } from "../app/api/grun/route";
import { schema, type DB } from "../db";

test("website inquiries are isolated, retry-safe and disabled by default", async (t) => {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  const cache = globalThis as unknown as { __stewardDb?: Promise<DB> };
  const old = cache.__stewardDb;
  const env = { ...process.env };
  cache.__stewardDb = Promise.resolve(db);
  t.after(async () => {
    cache.__stewardDb = old;
    for (const k of ["GRUN_SITE_ORIGIN", "GRUN_INTAKE_ORG"]) {
      if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
    }
    await pg.close();
  });
  const origin = "https://example.org";
  const owner = crypto.randomUUID(), other = crypto.randomUUID();
  await pg.exec("CREATE TABLE organizations(id uuid PRIMARY KEY)");
  await pg.query("INSERT INTO organizations(id) VALUES ($1),($2)", [owner, other]);
  await pg.exec(readFileSync("drizzle/0047_website_inquiries.sql", "utf8"));
  const sample = { requestId: crypto.randomUUID(), email: "sample@example.org", name: "Sample",
    company: "Sample bakery", preferred: "Flexible", brief: "Five sites" };
  const request = (data: unknown, source = origin) => new Request("https://app.example.org/api/grun", {
    method: "POST", headers: { origin: source, "content-type": "application/json" }, body: JSON.stringify(data),
  });
  delete process.env.GRUN_SITE_ORIGIN;
  assert.equal((await POST(request(sample))).status, 403);
  process.env.GRUN_SITE_ORIGIN = origin;
  process.env.GRUN_INTAKE_ORG = owner;
  assert.equal(OPTIONS(request(sample)).headers.get("access-control-allow-origin"), origin);
  assert.equal((await POST(request(sample, "https://other.example.org"))).status, 403);
  for (const invalid of [{...sample, orgId:other}, {...sample,email:"missing"}, {...sample,website:"bot"},
    {...sample,brief:"x".repeat(13000)}, {event:"visit",email:sample.email}, {event:"unknown"}]) {
    assert.equal((await POST(request(invalid))).status, 400);
  }
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await POST(request(sample))).json(), { received:true });
    assert.equal((await POST(request({ event:"visit" }))).status, 204);
  }
  const rows = await db.select().from(schema.websiteLeads);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].orgId, owner);
  assert.equal(rows[0].status, "new");
  const stats = await db.select().from(schema.websiteStats);
  assert.equal(stats.length, 1);
  assert.equal(stats[0].orgId, owner);
  assert.equal(stats[0].count, 2);
});
