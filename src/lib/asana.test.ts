import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { schema } from "@/db";
import { encrypt } from "./secrets";
import { api, asanaId } from "./asana-api";
import { linkTask, receive, syncAsana } from "./asana-sync";
import { suggest } from "./asana-match";

test("Asana task and project references are parsed without fetching pasted URLs", () => {
  assert.equal(asanaId("https://app.asana.com/1/123/project/555/task/444?focus=true"), "444");
  assert.equal(asanaId("https://app.asana.com/1/123/project/555/list", "project"), "555");
  assert.equal(asanaId("https://app.asana.com/0/123/444/f"), "444");
  assert.equal(asanaId("https://app.asana.com/1/123/project/555"), "");
  assert.equal(asanaId("https://example.com/task/444"), "");
});

test("Asana imports stay private, deduplicate and link without writing back or crossing tenants", async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, users, calendarEvents, asanaItems, asanaConnections, eventTasks, eventPlans } = schema;
  const [org, other] = await db.insert(organizations).values([{ name: "Test", slug: "test" }, { name: "Other", slug: "other" }]).returning();
  const orgId = org.id;
  const [owner] = await db.insert(users).values({ orgId, name: "Admin", email: "test@example.org", role: "admin", passwordHash: "" }).returning();
  const fixture = {
    orgId, key: "event1", title: "Youth Wednesdays", location: "Mission",
    startsAt: new Date("2027-01-07T01:00:00Z"), endsAt: new Date("2027-01-07T03:00:00Z")
  };
  const [one, two, foreign] = await db.insert(calendarEvents).values([fixture, { ...fixture, key: "event2", location: "Edinburg" }, { ...fixture, orgId: other.id }]).returning();
  const rules = { assignee: "12", project: "55", following: true, automatic: false, write: false };
  const [c] = await db.insert(asanaConnections).values({ orgId, owner: owner.id, secret: encrypt("fixture"), workspace: "99", workspaceName: "Test", actor: "1", account: "A", rules }).returning();
  const task = { gid: "87", name: "Youth Wednesdays", notes: "Mission doors", assignee: null, completed: false, due_on: "2027-01-06", workspace: { gid: "99" }, projects: [] };
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, options: RequestInit) => {
    calls.push(options.method || "GET");
    assert.equal(url.origin, "https://app.asana.com");
    if (url.pathname.endsWith("/stories")) return Response.json({ data: [{ resource_subtype: "comment_added", text: "Confirmed", created_by: { name: "Someone" } }] });
    if (url.pathname.endsWith("/87")) return Response.json({ data: task });
    return Response.json({ data: [task] });
  });
  assert.equal(await syncAsana(db, c, org.timezone), null);
  const rows = await db.select().from(asanaItems);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(row.taskId, null);
  assert.equal(suggest(row.data, [one, two], org.timezone)?.event.id, one.id);
  assert.equal(suggest({ ...row.data, notes: "" }, [one, two], org.timezone), null);
  assert.equal(suggest(row.data, [two], org.timezone), null);
  await assert.rejects(linkTask(db, c, row.id, foreign.id, false));
  await assert.rejects(receive(db, { ...c, orgId: other.id }, row.gid, row.data));
  await assert.rejects(api("fixture").task("87", "wrong"));
  await syncAsana(db, { ...c, rules: { ...rules, automatic: true } }, org.timezone);
  const [linked] = await db.select().from(eventTasks);
  assert.equal(linked.title, task.name);
  await linkTask(db, c, row.id, two.id, true);
  await linkTask(db, c, row.id, two.id, true);
  assert.equal(await db.$count(eventTasks), 1);
  const [local] = await db.select().from(eventTasks);
  assert.equal(local.teardown, true);
  assert.equal(local.planId, (await db.select().from(eventPlans).where(eq(eventPlans.key, two.key)))[0].id);
  await db.update(eventTasks).set({ title: "Local title" });
  task.completed = true;
  task.name = "Updated title";
  await syncAsana(db, c, org.timezone);
  const [updated] = await db.select().from(eventTasks);
  assert.equal(updated.done, true);
  assert.equal(updated.title, "Local title");
  assert.equal((await db.select().from(asanaItems))[0].data.comments?.[0].text, "Confirmed");
  assert.ok(calls.length > 0 && calls.every(method => method === "GET"));
  await api("fixture").send("87", "complete", "");
  await api("fixture").send("87", "comment", "Test");
  assert.deepEqual(calls.slice(-2), ["PUT", "POST"]);
});
