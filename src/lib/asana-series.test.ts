import "./test-fixtures/enable-events";
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { schema } from "@/db";
import { encrypt } from "./secrets";
import { approve, version, deferReview } from "./asana-review";
import { syncAsana } from "./asana-sync";
import { extendSeries } from "./event-series";
import { mappingFor, sameSource, reviewChoices } from "./asana-series";

test("weekly Asana copies bind once to planned work, including later feed dates and DST", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const {
    organizations,
    users,
    asanaConnections,
    calendarEvents,
    asanaItems,
    eventRules,
    eventPlans,
    eventTasks,
  } = schema;
  const [org] = await db
    .insert(organizations)
    .values({ name: "Test", slug: "test", timezone: "America/Chicago" })
    .returning();
  const orgId = org.id;
  const [owner] = await db
    .insert(users)
    .values({
      orgId,
      name: "Admin",
      role: "admin",
      email: "test@example.org",
      passwordHash: "",
    })
    .returning();
  const [c] = await db
    .insert(asanaConnections)
    .values({
      orgId,
      owner: owner.id,
      secret: encrypt("fixture"),
      workspace: "99",
      workspaceName: "Org",
      actor: "12",
      account: "Admin",
      rules: {
        assignee: "12",
        project: "55",
        following: false,
        automatic: false,
        write: false,
      },
    })
    .returning();
  const date = (instant: string, series = "youth", location = "Mission") => {
    const startsAt = new Date(instant);
    return {
      orgId,
      key: series + "|" + startsAt.toISOString(),
      title: "Youth Service",
      location,
      startsAt,
      endsAt: new Date(+startsAt + 7200000),
    };
  };
  const [first, second] = await db
    .insert(calendarEvents)
    .values([
      date("2027-03-11T01:00Z"),
      date("2027-03-18T00:00Z"),
      date("2027-03-18T00:00Z", "other", "Edinburg"),
    ])
    .returning();
  const task = (gid: string, due_on: string) => ({
    gid,
    due_on,
    workspace: { gid: "99" },
    projects: [{ gid: "55", name: "Facilities" }],
    assignee: { gid: "12", name: "Sam" },
    name: "Youth Doors & AC",
    notes: "Mission private details",
    completed: false,
  });
  const feed = [task("100", "2027-03-09")];
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    methods.push(init.method || "GET");
    const path = url.pathname.split("/").pop();
    return Response.json({
      data:
        path === "stories"
          ? []
          : path === "tasks"
            ? feed
            : feed.find((row) => row.gid === path),
    });
  });
  const sync = () => syncAsana(db, c, org.timezone);
  const get = async (gid: string) =>
    (await db.select().from(asanaItems).where(eq(asanaItems.gid, gid)))[0];
  assert.equal(await sync(), null);
  const root = await get("100");
  const form = new FormData();
  for (const [k, v] of Object.entries({
    kind: "event",
    approved: "yes",
    version: version(root.data),
    title: "Doors and AC",
    notes: "Approved instructions",
    item: root.id,
    event: first.id,
    due: "2027-03-09",
    scope: "future",
    also: second.id,
    follow: "on",
    completion: "independent",
    matchRepeats: "on",
  }))
    form.set(k, v);
  form.set("completion", "shared");
  await assert.rejects(approve(db, c, org, form), /independent/);
  form.set("completion", "independent");
  await approve(db, c, org, form);
  assert.equal(await db.$count(eventTasks), 2);
  const source = (await get("100")).taskId!;
  form.set("relink", "yes");
  form.set("linked", source);
  await approve(db, c, org, form);
  assert.equal(await db.$count(eventRules), 1);
  const [planned] = await db
    .select()
    .from(eventTasks)
    .where(eq(eventTasks.copiedFrom, source));
  assert.equal(planned.due, "2027-03-16");
  await db
    .update(eventTasks)
    .set({ title: "Local edit", done: true })
    .where(eq(eventTasks.id, planned.id));
  feed[0].completed = true;
  feed.push(task("101", "2027-03-16"));
  assert.equal(await sync(), null);
  assert.equal(await sync(), null);
  const linked = await get("101");
  assert.equal(linked.taskId, planned.id);
  assert.equal(linked.approval?.autoLinked, true);
  assert.equal(linked.approval?.notes, "Approved instructions");
  assert.equal(
    (
      await db
        .select()
        .from(eventPlans)
        .where(eq(eventPlans.id, linked.approval!.id))
    )[0].key,
    second.key,
  );
  const [edited] = await db
    .select()
    .from(eventTasks)
    .where(eq(eventTasks.id, planned.id));
  assert.equal(edited.title, "Local edit");
  assert.equal(edited.done, true);
  assert.equal(await db.$count(eventTasks), 2);
  feed.push(task("102", "2027-03-16"));
  assert.match((await sync()) ?? "", /review/);
  assert.equal((await get("102")).taskId, null);
  const taken = (await get("102")).data.recurringReview!;
  assert.equal(taken.linkedItem, linked.id);
  assert.equal(taken.eventId, second.id);
  assert.match(taken.reason, /already linked/);
  assert.equal(taken.expected[0].day, "2027-03-17");
  assert.equal(taken.expected[0].title, "Youth Service");
  feed[2].completed = true;
  feed.push(task("103", "2027-03-23"), task("104", "2027-03-23"));
  assert.match((await sync()) ?? "", /review/);
  assert.match((await get("103")).data.recurringReview!.reason, /No event/);
  await db.insert(calendarEvents).values(date("2027-03-25T00:00Z"));
  await extendSeries(db, orgId, org.timezone);
  await extendSeries(db, orgId, org.timezone);
  assert.match((await sync()) ?? "", /review/);
  for (const id of ["103", "104"]) assert.equal((await get(id)).taskId, null);
  const conflict = await get("103");
  assert.match(conflict.data.recurringReview!.reason, /2 incoming/);
  const [choice] = await reviewChoices(db, orgId, [source]);
  assert.ok(choice);
  assert.deepEqual(await reviewChoices(db, owner.id, [source]), []);
  await assert.rejects(
    deferReview(db, c, conflict.id, "stale", true),
    /Refresh/,
  );
  await deferReview(db, c, conflict.id, version(conflict.data), false);
  assert.equal((await get("103")).data.recurringReview, undefined);
  assert.equal((await get("103")).dismissed, false);
  await sync();
  const inline = async (gid: string) => {
    const candidate = await get(gid);
    const form = new FormData();
    for (const [k, v] of Object.entries({
      item: candidate.id,
      version: version(candidate.data),
      approved: "yes",
      kind: "event",
      scope: "one",
      resolveRecurring: "1",
      choice: choice.event + "/" + choice.task,
      title: candidate.data.title,
    }))
      form.set(k, v);
    return form;
  };
  const stale = await inline("104");
  const select = await inline("103");
  await approve(db, c, org, select);
  assert.equal((await get("103")).taskId, choice.task);
  assert.equal((await get("103")).approval!.notes, "");
  assert.deepEqual(await reviewChoices(db, orgId, [source]), []);
  await assert.rejects(approve(db, c, org, stale), /available task/);
  const other = await get("104");
  await deferReview(db, c, other.id, version(other.data), true);
  assert.ok((await get("104")).dismissed);
  assert.equal(await sync(), null);
  assert.ok((await get("103")).taskId);
  assert.equal((await get("104")).taskId, null);
  assert.equal(await db.$count(eventTasks), 3);
  const simple = { ...root.data, projects: [], projectIds: [] };
  const rule = mappingFor(c, simple, first, org.timezone);
  assert.equal(sameSource(c, simple, rule), true);
  assert.equal(sameSource(c, { ...simple, assigneeId: "13" }, rule), false);
  assert.equal(sameSource(c, { ...simple, notes: "Edinburg" }, rule), false);
  assert.equal(sameSource({ ...c, workspace: "999" }, simple, rule), false);
  assert.throws(
    () => mappingFor(c, { ...simple, due: null }, first, org.timezone),
    /due date/,
  );
  // A same-series date at another campus, two services on a day, or a cancelled
  // occurrence must never consume the next task or create a second checklist.
  const [next, collision] = await db
    .insert(calendarEvents)
    .values([
      date("2027-04-01T00:00Z", "youth", "Edinburg"),
      date("2027-04-01T02:00Z"),
    ])
    .returning();
  await extendSeries(db, orgId, org.timezone);
  feed.push(task("106", "2027-03-30"));
  assert.match((await sync()) ?? "", /review/);
  assert.equal((await get("106")).taskId, null);
  assert.match(
    (await get("106")).data.recurringReview!.reason,
    /Several events/,
  );
  await db.delete(calendarEvents).where(eq(calendarEvents.id, collision.id));
  assert.match((await sync()) ?? "", /review/);
  assert.equal((await get("106")).taskId, null);
  assert.match(
    (await get("106")).data.recurringReview!.reason,
    /Edinburg.*Mission/,
  );
  await db.delete(calendarEvents).where(eq(calendarEvents.id, next.id));
  assert.match((await sync()) ?? "", /review/);
  assert.equal((await get("106")).taskId, null);
  await db.insert(calendarEvents).values(date("2027-04-01T00:00Z"));
  const duplicate = await get("102");
  const manual = new FormData();
  for (const [k, v] of Object.entries({
    kind: "event",
    approved: "yes",
    version: version(duplicate.data),
    title: "Doors",
    item: duplicate.id,
    event: second.id,
    scope: "one",
  }))
    manual.set(k, v);
  await assert.rejects(approve(db, c, org, manual), /available task/);
  assert.equal(await db.$count(eventTasks), 5);
  feed[feed.length - 1].completed = true;
  await db.delete(eventRules);
  feed.push(task("105", "2027-03-30"));
  await sync();
  assert.equal((await get("105")).taskId, null);
  assert.ok(methods.every((method) => method === "GET"));
});
