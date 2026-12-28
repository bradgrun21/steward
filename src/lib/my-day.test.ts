import "./test-fixtures/enable-events";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { myDay } from "./my-day";
import { facilitiesBlocker } from "./event-rules";
import { snapshot } from "./event-plans";

test("Facilities exclusions never suppress unfinished tasks, reservations, alerts or active repairs", () => {
  const closed = new Set<string>();
  assert.equal(facilitiesBlocker({ orders: ["closed"] }, [{ done: true }], closed), "");
  assert.ok(facilitiesBlocker({}, [{ done: false }], closed));
  assert.ok(facilitiesBlocker({ orders: ["open"] }, [], new Set(["open"])));
  assert.ok(
    facilitiesBlocker(
      { alerts: { staff: "a", version: "v", question: "help", ready: false, code: "1" } },
      [],
      closed,
    ),
  );
  assert.ok(facilitiesBlocker({ equipment: [{ quantity: 1 } as import("@/db/schema").Reservation] }, [], closed));
});

test("My Day respects assignment, local times, team access and maintenance handoff", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [org, foreign] = await db
    .insert(schema.organizations)
    .values([
      { name: "A", slug: "a" },
      { name: "B", slug: "b" },
    ])
    .returning();
  const orgId = org.id;
  const [user, other] = await db
    .insert(schema.users)
    .values(["a", "b"].map((name) => ({ orgId, name, email: name + "@example.org", passwordHash: "" })))
    .returning();
  const assign = { orgId, assignedToId: user.id };
  const [pm] = await db
    .insert(schema.pmTasks)
    .values(
      ["Generated", "Later"].map((title) => ({
        ...assign,
        title,
        intervalUnit: "month" as const,
        intervalValue: 1,
        nextDueDate: "2027-01-07",
      })),
    )
    .returning();
  await db.insert(schema.workOrders).values([
    { ...assign, number: 1, title: "Inspect", pmTaskId: pm.id, dueDate: "2027-01-07" },
    { ...assign, number: 2, title: "Blocked", approvalStatus: "pending", dueDate: "2026-11-10" },
    { ...assign, number: 3, title: "Undated" },
    { ...assign, number: 4, title: "Other", assignedToId: other.id },
    { ...assign, number: 5, title: "Closed", status: "done" },
    { ...assign, number: 6, title: "Other organization", orgId: foreign.id },
  ]);
  const [event] = await db
    .insert(schema.calendarEvents)
    .values({
      orgId,
      key: "event",
      title: "Service",
      startsAt: new Date("2027-01-07T01:00Z"),
      endsAt: new Date("2027-01-07T03:00Z"),
    })
    .returning();
  const [plan] = await db
    .insert(schema.eventPlans)
    .values({ orgId, ...snapshot(event), details: { facilitiesHidden: true } })
    .returning();
  const base = { ...assign, planId: plan.id };
  await db.insert(schema.eventTasks).values([
    { ...base, title: "Lock", teardown: true, relativeMinutes: 30 },
    { ...base, title: "Open", relativeMinutes: 60 },
    { ...base, title: "Done", done: true },
  ]);
  const opts = {
    orgId,
    userId: user.id,
    today: "2027-01-06",
    zone: "America/Chicago",
    now: new Date("2027-01-07T00:30Z"),
  };
  const jobs = await myDay(db, { ...opts, hidden: [] });
  assert.deepEqual(
    jobs.map((j) => j.title),
    ["Blocked", "Open", "Lock", "Undated", "Inspect", "Later"],
  );
  assert.equal(jobs[0].canFinish, false);
  assert.deepEqual(
    jobs.filter((j) => j.late).map((j) => j.title),
    ["Blocked", "Open"],
  );
  assert.equal(jobs[2].time, "9:30 PM");
  assert.deepEqual(
    (await myDay(db, { ...opts, hidden: ["calendar", "maintenance", "compliance"] })).map((j) => j.title),
    ["Blocked", "Undated", "Inspect"],
  );
  assert.equal(
    (await myDay(db, { ...opts, hidden: ["calendar", "maintenance", "compliance", "work-orders"] })).length,
    0,
  );
});
