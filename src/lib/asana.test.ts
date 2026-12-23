import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { schema } from "@/db";
import { encrypt } from "./secrets";
import { api, asanaId } from "./asana-api";
import {approve,version} from "./asana-review";
import { receive, syncAsana } from "./asana-sync";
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
  const fd=new FormData();
  for(const [k,v] of Object.entries({kind:"event",version:version(row.data),title:"Reviewed",notes:"Approved text",category:"Lockup",item:row.id,event:foreign.id}))fd.set(k,v);
  await assert.rejects(approve(db,c,org,fd),/Confirm/);
  fd.set("approved","yes");
  await assert.rejects(approve(db,c,org,fd),/moved/);
  fd.set("event",one.id);
  await assert.rejects(receive(db, { ...c, orgId: other.id }, row.gid, row.data));
  await assert.rejects(api("fixture").task("87", "wrong"));
  await syncAsana(db, { ...c, rules: { ...rules, automatic: true } }, org.timezone);
  assert.equal(await db.$count(eventTasks),0);
  await approve(db,c,org,fd);
  await assert.rejects(approve(db,c,org,fd),/Already/);
  const [linked] = await db.select().from(eventTasks);
  assert.equal(linked.title,"Reviewed");
  assert.equal(linked.category,"Lockup");
  fd.set("relink","yes"); fd.set("linked",linked.id);fd.set("event",two.id);fd.set("phase","teardown");
  await approve(db,c,org,fd);
  await approve(db,c,org,fd);
  assert.equal(await db.$count(eventTasks), 1);
  const [local] = await db.select().from(eventTasks);
  assert.equal(local.teardown, true);
  assert.equal(local.planId, (await db.select().from(eventPlans).where(eq(eventPlans.key, two.key)))[0].id);
  await db.update(eventTasks).set({ title: "Local title" });
  task.completed = true;
  task.name = "Updated title";
  await syncAsana(db, c, org.timezone);
  const [updated] = await db.select().from(eventTasks);
  assert.equal(updated.done,false);
  assert.equal((await db.select().from(asanaItems))[0].approval?.notes,"Approved text");
  assert.equal(updated.title, "Local title");
  assert.equal((await db.select().from(asanaItems))[0].data.comments?.[0].text, "Confirmed");
  assert.ok(calls.length > 0 && calls.every(method => method === "GET"));
  for(const kind of ["order","inspection","maintenance","walkthrough"]){
    const draft=await receive(db,c,String(100+kind.length)+kind.length+String(kind.charCodeAt(0)),row.data);
    const form=new FormData();
    for(const [k,v] of Object.entries({kind,approved:"yes",version:"stale",item:draft.id,title:"Reviewed job",notes:"Staff only",owner:owner.id,due:"2027-03-12",interval:"1",unit:"year",priority:"high",phone:"5555550123",requester:"Demo",email:"demo@example.org"}))form.set(k,v);
    await assert.rejects(approve(db,c,org,form),/Source changed/);
    form.set("version",version(row.data));
    await approve(db,c,org,form);
    await assert.rejects(approve(db,c,org,form),/Already/);
  }
  const orders=await db.select().from(schema.workOrders);
  assert.equal(orders.length,1);
  assert.equal(orders[0].reporterContact,"+15555550123");
  assert.equal(orders[0].reporterSmsConsent,false);
  assert.equal(orders[0].reporterEmail,"demo@example.org");
  assert.equal(orders[0].assignedToId,owner.id);
  assert.equal(await db.$count(schema.pmTasks),2);
  assert.equal(await db.$count(schema.walkthroughs),1);
  assert.equal(await db.$count(schema.smsMessages),0);
  assert.ok(calls.every(method=>method==="GET"));
  await api("fixture").send("87", "complete", "");
  await api("fixture").send("87", "comment", "Test");
  assert.deepEqual(calls.slice(-2), ["PUT", "POST"]);
});
