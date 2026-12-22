import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { assignedEvents, schedule, snapshot } from "./event-plans";

test("calendar replacements keep the plan, pause Today and never cross organizations", async t => {
  const client = new PGlite();
  t.after(() => client.close());
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, users, calendarEvents, eventPlans, eventTasks } = schema;
  const [org, other] = await db.insert(organizations).values([
    { name: "Test", slug: "test" }, { name: "Other", slug: "other" }
  ]).returning();
  const orgId = org.id;
  const [user] = await db.insert(users).values({
    orgId, name: "Demo", email: "demo@example.com", passwordHash: ""
  }).returning();
  const base = {
    orgId, key: "service|1", title: "Service",
    startsAt: new Date("2026-12-25T01:00Z"), endsAt: new Date("2026-12-25T02:00Z")
  };
  const [event] = await db.insert(calendarEvents).values([base, { ...base, orgId: other.id }]).returning();
  const [plan] = await db.insert(eventPlans).values({ orgId, ...snapshot(event), details: { contact: "Pat" } }).returning();
  const [job] = await db.insert(eventTasks).values({ orgId, planId: plan.id, title: "Chairs", assignedToId: user.id }).returning();
  const today = () => assignedEvents(orgId, user.id, "2026-12-24", "America/Chicago", db);
  assert.equal((await today()).length, 1);
  assert.equal((await schedule(other.id, db)).plans.length, 0);
  await db.delete(calendarEvents).where(eq(calendarEvents.id, event.id));
  assert.equal((await today()).length, 0);
  const [moved] = await db.insert(calendarEvents).values({ ...base, key: "service|2" }).returning();
  assert.equal((await today()).length, 0);
  await db.update(eventPlans).set(snapshot(moved)).where(eq(eventPlans.id, plan.id));
  const result = await schedule(orgId, db);
  assert.equal(result.byKey.get(moved.key)?.details.contact, "Pat");
  assert.equal(result.tasksByPlan.get(plan.id)?.[0].id, job.id);
  assert.equal((await today()).length, 1);
  await db.update(eventTasks).set({ done: true }).where(eq(eventTasks.id, job.id));
  assert.equal((await today()).length, 0);
});
