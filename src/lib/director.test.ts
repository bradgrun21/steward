import "./test-fixtures/enable-events";
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import type { Session } from "./auth";
import { assign, roster, visibleRisks } from "./director";
import { workload } from "./director-view";
import { teamAssignments, myDay } from "./my-day";
import { snapshot } from "./event-plans";

test("Director excludes hidden, ready and past events while retaining overnight work", () => {
  const today = "2027-02-03";
  const event = { day: "2027-02-02", end: today, hidden: false, ready: false };
  assert.deepEqual(
    visibleRisks(
      [event, { ...event, hidden: true }, { ...event, ready: true }, { ...event, end: "2027-02-02" }],
      today,
    ),
    [event],
  );
});
test("Director assignments respect permissions, tenant, shared work and stale edits", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [org, b] = await db
    .insert(schema.organizations)
    .values([
      { name: "Team", slug: "team" },
      { name: "Other", slug: "other" },
    ])
    .returning();
  const orgId = org.id;
  const [lead, worker, restricted, client, other, inactive] = await db
    .insert(schema.users)
    .values(
      ["Lead", "Staff", "Restricted", "Client", "Other", "Inactive"].map((name, i) => ({
        name,
        email: name + "@example.org",
        orgId: i === 4 ? b.id : orgId,
        passwordHash: "",
        role: i === 3 ? ("client" as const) : ("staff" as const),
        canDirect: i === 0,
        active: i !== 5,
        hiddenTabs: i === 2 ? ["work-orders"] : [],
      })),
    )
    .returning();
  const s: Session = { org, user: { ...lead, role: "staff" }, siteAdmin: false, home: null, hidden: [] };
  const regular: Session = { ...s, user: { ...worker, role: "staff" } };
  const people = await roster(db, orgId);
  assert.equal(people.length, 3);
  const today = "2027-02-03",
    now = new Date(today + "T16:00Z");
  const [job, foreign] = await db
    .insert(schema.workOrders)
    .values([
      { orgId, number: 1, title: "Check", dueDate: "2027-02-02", approvalStatus: "pending" },
      { orgId: b.id, number: 1, title: "Foreign" },
      { orgId, number: 2, title: "Later", dueDate: "2027-02-13" },
      { orgId, number: 3, title: "Complete", status: "done" },
    ])
    .returning();
  const [event] = await db
    .insert(schema.calendarEvents)
    .values({
      orgId,
      key: "k",
      title: "Test",
      startsAt: new Date(today + "T20:00Z"),
      endsAt: new Date(today + "T21:00Z"),
    })
    .returning();
  const [plan] = await db
    .insert(schema.eventPlans)
    .values({ orgId, ...snapshot(event) })
    .returning();
  const [task] = await db
    .insert(schema.eventTasks)
    .values({ orgId, planId: plan.id, title: "Shared", assignedToId: worker.id })
    .returning();
  await db
    .insert(schema.eventPlans)
    .values({ orgId, ...snapshot(event), key: "other", details: { sharedTasks: [task.id] } });

  await assert.rejects(teamAssignments(db, regular, today, now));
  const all = await teamAssignments(db, s, today, now);
  assert.equal(all.length, 3);
  const selected = workload(all, people, today, "7 days");
  assert.equal(selected.jobs.length, 2);
  assert.equal(selected.members[0].jobs.length, 1);
  assert.equal(selected.unassigned.length, 1);
  assert.equal(selected.overdue.length, 1);
  assert.equal(selected.approval.length, 1);
  assert.equal(workload(all, people, today, "All dates").jobs.length, 3);
  assert.equal((await teamAssignments(db, { ...s, hidden: ["calendar"] }, today, now)).length, 2);
  assert.equal(
    workload([{ ...all[0], owner: null, external: true }], people, today, "All dates").unassigned.length,
    0,
  );

  const input = { kind: "order" as const, id: job.id, previous: null, owner: worker.id, shared: false };
  for (const owner of [client.id, restricted.id, other.id, inactive.id])
    assert.ok((await assign(db, s, { ...input, owner })).error);
  assert.ok((await assign(db, regular, input)).error);
  assert.ok((await assign(db, { ...s, hidden: ["work-orders"] }, input)).error);
  assert.ok((await assign(db, s, { ...input, id: foreign.id })).error);
  assert.ok((await assign(db, s, input)).ok);
  assert.ok((await assign(db, s, { ...input, owner: lead.id })).error);
  assert.equal(await db.$count(schema.workOrderEvents), 1);
  const ev = { ...input, id: task.id, kind: "event" as const, previous: worker.id, owner: lead.id };
  assert.ok((await assign(db, s, ev)).error);
  assert.ok((await assign(db, s, { ...ev, shared: true })).ok);
  const mine = await myDay(db, { orgId, userId: worker.id, today, now, zone: org.timezone, hidden: [] });
  assert.equal(mine.length, 1);
  assert.equal(mine[0].approval, true);
});
