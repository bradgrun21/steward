import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { orgData } from "./backup";
import { sign } from "./offsite";
import { restoreOrg, type RecordsCopy } from "./restore";

test("requests are signed the way Amazon's published examples are", () => {
  const s = { key: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" };
  const when = new Date("2013-05-24T00:00:00Z");
  const signature = (q: string) => sign("GET", new URL(`https://examplebucket.s3.amazonaws.com/?${q}`), Buffer.alloc(0), s, when).Authorization.split("Signature=")[1];
  assert.equal(signature("lifecycle="), "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543");
  assert.equal(signature("max-keys=2&prefix=J"), "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
});

test("a records copy goes back into an empty database as it was", async (t) => {
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const previous = cache.__stewardDb;
  const clients = [new PGlite(), new PGlite()];
  const [from, to] = clients.map((c) => drizzle(c, { schema }));
  t.after(async () => {
    cache.__stewardDb = previous;
    await Promise.all(clients.map((c) => c.close()));
  });
  await Promise.all([from, to].map((db) => migrate(db, { migrationsFolder: "drizzle" })));
  cache.__stewardDb = Promise.resolve(from);
  const { organizations, users, locations, workOrders, workOrderEvents } = schema;
  const [home, org] = await from.insert(organizations).values([{ name: "Home", slug: "home" }, { name: "Bakery", slug: "bakery", extras: ["utilities"], nextWorkOrderNumber: 7 }]).returning();
  const [owner] = await from.insert(users).values({ orgId: home.id, name: "Owner", email: "o@example.org", passwordHash: "secret-hash", role: "admin", siteAdmin: true }).returning();
  const [manager] = await from.insert(users).values({ orgId: org.id, name: "Manager", email: "m@example.org", passwordHash: "secret-hash", role: "client", canApprove: true }).returning();
  const [building] = await from.insert(locations).values({ orgId: org.id, name: "Shop" }).returning();
  const [room] = await from.insert(locations).values({ orgId: org.id, name: "Kitchen", parentId: building.id }).returning();
  const [wo] = await from.insert(workOrders).values({ orgId: org.id, number: 6, title: "Leak", locationId: room.id, createdById: manager.id, approvedById: owner.id, photos: ["a.jpg"], completedAt: new Date("2026-12-01T15:30:00Z"), dueDate: "2026-12-05" }).returning();
  await from.insert(workOrderEvents).values({ orgId: org.id, workOrderId: wo.id, userId: owner.id, type: "comment", body: "Fixed" });

  const text = JSON.stringify(await orgData(org));
  assert.ok(!text.includes("secret-hash"));
  const { skipped } = await restoreOrg(to, JSON.parse(text) as RecordsCopy);
  assert.deepEqual(skipped, []);
  const read = async (db: DB) => ({
    org: { ...(await db.select().from(organizations).where(eq(organizations.id, org.id)))[0], eventsToken: null },
    places: await db.select().from(locations).where(eq(locations.orgId, org.id)).orderBy(asc(locations.name)),
    jobs: await db.select().from(workOrders).where(eq(workOrders.orgId, org.id)),
    log: await db.select().from(workOrderEvents).where(eq(workOrderEvents.orgId, org.id)),
  });
  const before = await read(from), after = await read(to);
  // the owner belongs to another organisation that isn't in this copy, so only those two links are blank
  assert.deepEqual(after, { ...before, jobs: before.jobs.map((j) => ({ ...j, approvedById: null })), log: before.log.map((l) => ({ ...l, userId: null })) });
  const [back] = await to.select().from(users);
  assert.equal(back.role, "client");
  assert.equal(back.canApprove, true);
  await assert.rejects(restoreOrg(to, JSON.parse(text) as RecordsCopy), /already in the database/);
});
