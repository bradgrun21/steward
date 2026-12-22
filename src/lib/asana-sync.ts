import { distribute, taskPayload, SeriesError } from "./event-series";
import { and, eq, isNotNull, asc } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { AsanaConnection, AsanaData } from "@/db/schema";
import { client, AsanaError } from "./asana-api";
import { snapshot } from "./event-plans";
import { suggest } from "./asana-match";

const { asanaConnections: connections, asanaItems: items, calendarEvents: events, eventPlans: plans, eventTasks: tasks } = schema;
export function failure(e: unknown) {
  return e instanceof AsanaError || e instanceof SeriesError ? e.message : "Could not finish the Asana request. Refresh and check the connection.";
}

export async function connection(db: DB, orgId: string) {
  return (await db.select().from(connections).where(eq(connections.orgId, orgId)))[0];
}
export const current = (c: AsanaConnection) => and(eq(connections.orgId, c.orgId), eq(connections.revision, c.revision));
export const source = (c: AsanaConnection) => and(eq(items.orgId, c.orgId), eq(items.workspace, c.workspace));

async function check(tx: DB, c: AsanaConnection) {
  const [row] = await tx.select({ id: connections.orgId }).from(connections).where(current(c)).for("share");
  if (!row) throw new AsanaError("Connection changed. Refresh the page.");
}

export async function receive(db: DB, c: AsanaConnection, gid: string, data: AsanaData, started = new Date()) {
  return db.transaction(async tx => {
    await check(tx, c);
    const orgId = c.orgId;
    const [old] = await tx.select().from(items).where(and(source(c), eq(items.gid, gid))).for("update");
    if (old && old.refreshed > started) return old;
    if (!old) {
      const [inserted] = await tx.insert(items).values({ orgId, workspace: c.workspace, gid, data, refreshed: started }).onConflictDoNothing().returning();
      if (inserted) return inserted;
      return (await tx.select().from(items).where(and(source(c), eq(items.gid, gid))))[0];
    }
    if (old.taskId) {
      // Only follow fields still in agreement with the last import. A staff edit wins.
      const [local] = await tx.select().from(tasks).where(and(eq(tasks.orgId, orgId), eq(tasks.id, old.taskId))).for("update");
      if (local) {
        const patch: Partial<typeof tasks.$inferInsert> = {};
        if (local.done === old.data.completed && data.completed !== old.data.completed) patch.done = data.completed;
        if (local.title === old.data.title && data.title !== old.data.title) patch.title = data.title;
        if (local.due === old.data.due && data.due !== old.data.due) patch.due = data.due;
        if (Object.keys(patch).length) await tx.update(tasks).set(patch).where(and(eq(tasks.orgId, orgId), eq(tasks.id, local.id)));
      }
    }
    const [updated] = await tx.update(items).set({ data, refreshed: started }).where(and(source(c), eq(items.id, old.id))).returning();
    return updated;
  });
}

export async function linkTask(db: DB, c: AsanaConnection, itemId: string, eventId: string, teardown: boolean, automatic = false, bulk?:{fd:FormData;zone:string}) {
  return db.transaction(async tx => {
    await check(tx, c);
    const { orgId } = c;
    const [item] = await tx.select().from(items).where(and(source(c), eq(items.id, itemId))).for("update");
    if (!item) throw new AsanaError("Task unavailable.");
    if (automatic && (item.taskId || item.dismissed || item.data.completed)) return;
    const [event] = await tx.select().from(events).where(and(eq(events.orgId, orgId), eq(events.id, eventId))).for("share");
    if (!event) throw new AsanaError("The event moved or was removed. Refresh and select again.");
    await tx.insert(plans).values({ orgId, ...snapshot(event) }).onConflictDoNothing();
    const [plan] = await tx.select().from(plans).where(and(eq(plans.orgId, orgId), eq(plans.key, event.key)));
    const planId = plan.id;
    let taskId = item.taskId;
    if (taskId) {
      await tx.update(tasks).set({ planId, teardown }).where(and(eq(tasks.orgId, orgId), eq(tasks.id, taskId)));
    } else {
      const { title, due, completed } = item.data;
      const [created] = await tx.insert(tasks).values({ orgId, title, due, done: completed, planId, teardown }).returning();
      taskId = created.id;
    }
    if(bulk){
      const [linked]=await tx.select().from(tasks).where(and(eq(tasks.orgId,orgId),eq(tasks.id,taskId)));
      await distribute(tx,event,bulk.zone,bulk.fd,taskPayload(linked,event,bulk.zone,bulk.fd));
    }
    // If staff remove the linked checklist task later, do not silently recreate it.
    await tx.update(items).set({ taskId, dismissed: true }).where(and(source(c), eq(items.id, item.id)));
    return planId;
  });
}

const active = new Set<string>();
// Use the same campus overrides as the Events directory when choosing between sites.
export async function matchCalendar(db: DB, orgId: string) {
  const rows = await db.select({ event: events, details: plans.details }).from(events)
    .leftJoin(plans, and(eq(plans.orgId, orgId), eq(plans.key, events.key)))
    .where(eq(events.orgId, orgId)).orderBy(events.startsAt);
  return rows.map(({ event, details }) => ({ ...event, location: [details?.campus, event.location].filter(Boolean).join(" · ") }));
}

export async function syncAsana(db: DB, c: AsanaConnection, zone: string) {
  if (active.has(c.orgId)) throw new AsanaError("A refresh is already running.");
  active.add(c.orgId);
  const started = new Date();
  const warnings = new Set<string>();
  try {
    const service = client(c);
    const found = new Map<string, AsanaData>();
    const projectTasks = new Set<string>();
    for (const rule of ["project", "assignee", "following"] as const) {
      if (!c.rules[rule]) continue;
      try {
        const { rows, more } = await service.discover(c, rule);
        for (const [id, data] of rows) {
          found.set(id, data);
          if (rule === "project") projectTasks.add(id);
        }
        if (more) warnings.add("Only the first 500 matches per rule were checked. Narrow the source.");
      } catch (e) { warnings.add(failure(e)); }
    }
    // Rotate through linked items, including tasks removed from the active source lists.
    const linked = await db.select().from(items).where(and(source(c), isNotNull(items.taskId))).orderBy(asc(items.refreshed));

    for (const row of linked.slice(0, 30)) {

      try {
        const data = found.get(row.gid) ?? await service.task(row.gid, c.workspace);
        try { data.comments = await service.comments(row.gid); }
        catch (e) { warnings.add(failure(e)); data.comments = row.data.comments; }
        await receive(db, c, row.gid, data, started);
      } catch (e) {
        warnings.add(failure(e));
        // An inaccessible item must not block all subsequent refreshes.
        await db.update(items).set({ refreshed: started }).where(and(source(c), eq(items.id, row.id)));
      }
    }
    const existing = new Set(linked.map(row => row.gid));
    const calendar = c.rules.automatic ? await matchCalendar(db, c.orgId) : [];
    for (const [id, data] of found) {
      if (existing.has(id)) continue;
      const row = await receive(db, c, id, data, started);
      if (!row || row.dismissed || row.taskId || !projectTasks.has(id) || !calendar.length) continue;
      const match = suggest(data, calendar, zone);
      if (match?.strong) await linkTask(db, c, row.id, match.event.id, /tear\s*down|reset|clean\s*up/i.test(data.title), true);
    }
  } catch (e) { warnings.add(failure(e)); }
  finally { active.delete(c.orgId); }
  const warning = [...warnings].join(" ") || null;
  await db.update(connections).set({ lastSync: started, warning }).where(current(c));
  return warning;
}

export async function refreshAsana() {
  const db = await getDb();
  const { organizations, users } = schema;
  const all = await db.select({ c: connections, zone: organizations.timezone }).from(connections)
    .innerJoin(organizations, eq(organizations.id, connections.orgId))
    .innerJoin(users, and(eq(users.id, connections.owner), eq(users.orgId, connections.orgId), eq(users.active, true), eq(users.role, "admin")));
  for (const { c, zone } of all) {
    if (!c.lastSync || Date.now() - c.lastSync.getTime() >= 9 * 60000) await syncAsana(db, c, zone);
  }
}
