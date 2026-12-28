import { eventsEnabled, eventsPausedMessage } from "./events-switch";
import { mappingFor, sameSource, reconcileSeries } from "./asana-series";
import { distribute, taskPayload, SeriesError, seriesId } from "./event-series";
import { and, eq, isNotNull, asc } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { AsanaConnection, AsanaData } from "@/db/schema";
import { client, AsanaError } from "./asana-api";
import { snapshot } from "./event-plans";
import { peopleRules } from "./asana-routing";

const { asanaConnections: connections, asanaItems: items, calendarEvents: events, eventPlans: plans, eventTasks: tasks } = schema;
export function failure(e: unknown) {
  return e instanceof AsanaError || e instanceof SeriesError ? e.message : "Could not finish the Asana request. Refresh and check the connection.";
}

export async function connection(db: DB, orgId: string) {
  if (!eventsEnabled) return undefined;
  return (await db.select().from(connections).where(eq(connections.orgId, orgId)))[0];
}
export const current = (c: AsanaConnection) => and(eq(connections.orgId, c.orgId), eq(connections.revision, c.revision));
export const source = (c: AsanaConnection) => and(eq(items.orgId, c.orgId), eq(items.workspace, c.workspace));

async function check(tx: DB, c: AsanaConnection) {
  const [row] = await tx.select({ id: connections.orgId }).from(connections).where(current(c)).for("share");
  if (!row) throw new AsanaError("Connection changed. Refresh the page.");
}

export async function receive(db: DB, c: AsanaConnection, gid: string, data: AsanaData, started = new Date()) {
  if (!eventsEnabled) throw new AsanaError(eventsPausedMessage);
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
    if (old.taskId && !old.approval) {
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

export async function linkTask(tx: DB, c: AsanaConnection, item: typeof items.$inferSelect,
  eventId:string, teardown:boolean, category:string|null, bulk:{fd:FormData;zone:string},
  draft?: {title:string;due:string|null;assignedToId:string|null}) {
    if (!eventsEnabled) throw new AsanaError(eventsPausedMessage);
    const {orgId}=c;
    const [event] = await tx.select().from(events).where(and(eq(events.orgId, orgId), eq(events.id, eventId))).for("share");
    if (!event) throw new AsanaError("The event moved or was removed. Refresh and select again.");
    await tx.insert(plans).values({ orgId, ...snapshot(event) }).onConflictDoNothing();
    const [plan] = await tx.select().from(plans).where(and(eq(plans.orgId, orgId), eq(plans.key, event.key)));
    const planId = plan.id;
    // Serialize mapping approvals per organization, including different anchor weeks.
    await tx.select({id: schema.organizations.id}).from(schema.organizations)
      .where(eq(schema.organizations.id,orgId)).for("update");
    const {fd,zone}=bulk;
    const automatic = fd.has("matchRepeats");
    if (automatic && (event.manual || !fd.has("follow") || !["future","all"].includes(String(fd.get("scope"))) || fd.get("completion")==="shared"))
      throw new SeriesError("Choose independent tasks and follow future calendar dates for automatic links.");
    const mapping = automatic ? mappingFor(c,item.data,event,zone,plan.details.campus) : undefined;
    // A second approval, or a manual review after an ambiguous import, must
    // not start a parallel chain of copies for the same assignment.
    const r=schema.eventRules;
    const rules=await tx.select().from(r).where(eq(r.orgId,orgId));
    if (item.taskId && rules.some(rule=>rule.payload.kind==="task" && rule.payload.asana &&
        rule.payload.id===item.taskId && rule.payload.asana.anchor!==event.key))
      throw new SeriesError("Stop following the original series before changing the anchor date.");
    if (automatic && rules.some(rule=>rule.payload.kind==="task" && rule.payload.asana &&
        rule.series!==seriesId(event) && sameSource(c,item.data,rule.payload.asana)))
      throw new SeriesError("This Asana pattern already follows another series. Use a distinct task title or stop the old assignment.");
    const matching=rules.flatMap(rule=>{
      const x=rule.payload;
      return rule.series===seriesId(event) && x.kind==="task" && x.asana && sameSource(c,item.data,x.asana) ? [x.id] : [];
    });
    if (matching.length && !matching.includes(item.taskId ?? "") && automatic)
      throw new SeriesError("This assignment already follows the series. Link this date only or stop the existing rule first.");
    if(fd.has("resolveRecurring") && (!matching.length || !item.data.recurringReview || plan.details.facilitiesHidden))
      throw new SeriesError("This assignment changed. Sync again and choose an available date.");
    if (!item.taskId && matching.length) {
      const planned=(await tx.select().from(tasks).where(and(eq(tasks.orgId,orgId),eq(tasks.planId,planId))).for("update"))
        .filter(t=>matching.includes(t.copiedFrom ?? t.id));
      if (planned.length!==1 || await tx.$count(items,eq(items.taskId,planned[0].id)))
        throw new SeriesError("This date has no unique available task. Check the series assignment and existing Asana links.");
      if(fd.has("resolveRecurring") && (planned[0].id!==fd.get("planned") || !item.data.recurringReview?.expected.some(e=>e.source===planned[0].copiedFrom && e.series===seriesId(event))))
        throw new SeriesError("This checklist changed. Refresh and review it again.");
      if (fd.get("scope") && fd.get("scope")!=="one") throw new SeriesError("Choose this event only to use the existing planned task.");
      await tx.update(items).set({taskId:planned[0].id,dismissed:true}).where(and(source(c),eq(items.id,item.id)));
      return planId;
    }
    let taskId = item.taskId;
    if (taskId) {
      const [original]=await tx.select().from(tasks).where(and(eq(tasks.orgId,orgId),eq(tasks.id,taskId))).for("update");
      if (!original) throw new SeriesError("This checklist task was removed. Refresh the inbox.");
      if (original.copiedFrom && (original.planId !== planId || (fd.get("scope") && fd.get("scope") !== "one")))
        throw new SeriesError("This task belongs to a planned date. Change the series from its original assignment.");
      if (matching.includes(taskId) && original.planId !== planId)
        throw new SeriesError("Stop following the original series before changing the anchor date.");
      await tx.update(tasks).set({ planId, teardown, category }).where(and(eq(tasks.orgId, orgId), eq(tasks.id, taskId)));
    } else {
      if (!draft) throw new AsanaError("Review this task first.");
      const [created] = await tx.insert(tasks).values({ orgId, ...draft, done: item.data.completed, planId, teardown, category }).returning();
      taskId = created.id;
    }
    if(bulk){
      const [linked]=await tx.select().from(tasks).where(and(eq(tasks.orgId,orgId),eq(tasks.id,taskId)));
      const payload=taskPayload(linked,event,zone,fd);
      if (mapping && payload.kind==="task") {
        if (linked.copiedFrom) throw new SeriesError("Edit the original Asana assignment to change automatic links.");
        payload.asana=mapping;
      }
      await distribute(tx,event,zone,fd,payload);
    }
    // If staff remove the linked checklist task later, do not silently recreate it.
    await tx.update(items).set({ taskId, dismissed: true }).where(and(source(c), eq(items.id, item.id)));
    return planId;
}

// worth knowing on the Asana screen, but nothing has failed
const TOO_MANY = "Only the first 500 matches per rule were checked. Narrow the source.";
const active = new Set<string>();
// Use the same campus overrides as the Events directory when choosing between sites.
export async function matchCalendar(db: DB, orgId: string) {
  if (!eventsEnabled) return [];
  const rows = await db.select({ event: events, details: plans.details }).from(events)
    .leftJoin(plans, and(eq(plans.orgId, orgId), eq(plans.key, events.key)))
    .where(eq(events.orgId, orgId)).orderBy(events.startsAt);
  return rows.map(({ event, details }) => ({ ...event, location: [details?.campus, event.location].filter(Boolean).join(" · ") }));
}

export async function syncAsana(db: DB, c: AsanaConnection, zone: string) {
  if (!eventsEnabled) return eventsPausedMessage;
  if (active.has(c.orgId)) throw new AsanaError("A refresh is already running.");
  active.add(c.orgId);
  const started = new Date();
  const warnings = new Set<string>();
  let review=0;
  try {
    const service = client(c);
    const found = new Map<string, AsanaData>();
    const {assignees, collaborators} = peopleRules(c.rules,c.actor);
    let complete=true;
    const filters = [
      ...(c.rules.project ? [{rule:"project" as const, person:""}] : []),
      ...assignees.map(person=>({rule:"assignee" as const,person})),
      ...collaborators.map(person=>({rule:"following" as const,person}))
    ];
    for (const {rule, person} of filters) {
      try {
        const { rows, more } = await service.discover(c, rule, person);
        for (const [id, data] of rows) found.set(id, data);
        if (more) { complete=false; warnings.add(TOO_MANY); }
      } catch (e) { complete=false; warnings.add(failure(e)); }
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
    // Collect the entire batch before deciding if a match is unique.
    for (const [id, data] of found) {
      if (!existing.has(id)) await receive(db, c, id, data, started);
    }
    if (complete) {
      review = await reconcileSeries(db,c,zone,new Set(found.keys()));
    }
  } catch (e) { warnings.add(failure(e)); }
  finally { active.delete(c.orgId); }
  const warning = [...warnings].join(" ") || null;
  await db.update(connections).set({ lastSync: started, warning }).where(current(c));
  // Review counts are an inbox state, not a scheduled job failure.
  return warning ?? (review ? "Open the recurring task review below." : null);
}

/** Refreshes every connected organisation. Returns what is currently wrong with any of them. */
export async function refreshAsana(): Promise<string[]> {
  if (!eventsEnabled) return [];
  const db = await getDb();
  const { organizations, users } = schema;
  const all = await db.select({ c: connections, zone: organizations.timezone }).from(connections)
    .innerJoin(organizations, eq(organizations.id, connections.orgId))
    .innerJoin(users, and(eq(users.id, connections.owner), eq(users.orgId, connections.orgId), eq(users.active, true), eq(users.role, "admin")));
  for (const { c, zone } of all) {
    if (!c.lastSync || Date.now() - c.lastSync.getTime() >= 9 * 60000) await syncAsana(db, c, zone);
  }
  // syncAsana keeps its trouble on the connection; read it back so a round with nothing due still reports it
  const now = await db.select({ name: organizations.name, warning: connections.warning }).from(connections)
    .innerJoin(organizations, eq(organizations.id, connections.orgId)).where(isNotNull(connections.warning));
  return now.flatMap(({ name, warning }) => {
    const trouble = warning!.replace(TOO_MANY, "").trim();
    return trouble ? [`${name}: ${trouble}`] : [];
  });
}
