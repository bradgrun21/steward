import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { schedule } from "./event-plans";
import { saveManual } from "./manual-events";

test("manual events preserve linked work across edits, isolate tenants and reject edits to feed events", async t => {
  const client = new PGlite();
  t.after(() => client.close());
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, calendarEvents: c, eventTasks, eventPlans } = schema;
  const [org, other] = await db.insert(organizations).values([
    { name: "Church", slug: "church" }, { name: "Other", slug: "other" },
  ]).returning();
  const input = { title: "Training", date: "2027-03-14", location: "Hall", campus: "Mission",
    start: "19:30", end: "21:30", allDay: false, overnight: false, description: "" };
  for (const patch of [{ title: " " }, { date: "2027-02-30" }, { start: "02:30" }, { end: "11:00" }]) {
    assert.ok((await saveManual(db, org, null, { ...input, ...patch })).error);
  }
  const result = await saveManual(db, org, null, input);
  assert.ok(result.planId);
  const planId = result.planId;
  const [event] = (await schedule(org.id, db)).events;
  assert.equal(event.manual, true);
  assert.equal(event.startsAt.toISOString(), "2027-03-15T00:30:00.000Z");
  await db.insert(eventTasks).values({ title: "Chairs", planId, orgId: org.id });
  await db.update(eventPlans).set({ details: { contact: "Test coordinator" } }).where(eq(eventPlans.id, planId));
  assert.ok((await saveManual(db, other, event.id, input)).error);
  const [external] = await db.insert(c).values({ orgId: org.id, key: "external", title: "Feed", startsAt: event.startsAt, endsAt: event.endsAt }).returning();
  assert.ok((await saveManual(db, org, external.id, input)).error);
  await db.delete(c).where(and(eq(c.orgId, org.id), eq(c.manual, false)));
  assert.equal((await saveManual(db, org, event.id, { ...input, end: "01:00", overnight: true })).planId, planId);
  assert.equal((await schedule(org.id, db)).events[0].endsAt.toISOString(), "2027-03-15T06:00:00.000Z");
  await saveManual(db, org, event.id, { ...input, allDay: true, campus: "Edinburg" });
  const state = await schedule(org.id, db);
  assert.equal(state.events.length, 1);
  assert.equal(state.events[0].endsAt.getTime() - state.events[0].startsAt.getTime(), 23 * 3600000);
  assert.equal(state.plans[0].details.contact, "Test coordinator");
  assert.equal(state.plans[0].details.campus, "Edinburg");
  assert.equal(state.tasksByPlan.get(planId)?.[0].title, "Chairs");
});
