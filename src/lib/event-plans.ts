import {taskTime} from "./event-timing";
import { and, eq, asc } from "drizzle-orm";
import { getDb, schema, type DB } from "@/db";
import type { CalendarEventRow, EventTask } from "@/db/schema";

const { calendarEvents: c, eventPlans: p, eventTasks: t } = schema;
export function snapshot({ key, title, location, startsAt, endsAt }: CalendarEventRow) {
  return { key, title, location, startsAt, endsAt };
}

export async function schedule(orgId: string, database?: DB) {
  const db = database ?? await getDb();
  const [events, plans, tasks] = await Promise.all([
    db.select().from(c).where(eq(c.orgId, orgId)).orderBy(c.startsAt),
    db.select().from(p).where(eq(p.orgId, orgId)),
    db.select().from(t).where(eq(t.orgId, orgId)).orderBy(asc(t.createdAt)),
  ]);
  const byKey = new Map(plans.map(plan => [plan.key, plan]));
  const current = new Map(events.map(event => [event.key, event]));
  const tasksByPlan = new Map<string, EventTask[]>();
  const taskById = new Map(tasks.map(task => [task.id, task]));
  for (const task of tasks) {
    const list = tasksByPlan.get(task.planId) ?? [];
    list.push(task);
    tasksByPlan.set(task.planId, list);
  }
  for (const plan of plans) {
    const list = tasksByPlan.get(plan.id) ?? [];
    for (const id of plan.details.sharedTasks ?? []) {
      const task = taskById.get(id);
      if (task && !list.includes(task)) list.push(task);
    }
    tasksByPlan.set(plan.id, list);
  }
  return { events, plans, tasks, byKey, current, tasksByPlan };
}

export async function assignedEvents(orgId: string, userId: string|null, today: string, zone: string, database?: DB, through=today) {
  const db = database ?? await getDb();
  const rows = await db.select({ owner:t.assignedToId,ref:t.id,key:p.key,location:c.location,category:t.category, task: t.title, due: t.due, id: p.id, event: c.title, start: c.startsAt, endsAt:c.endsAt,relativeMinutes:t.relativeMinutes, teardown: t.teardown })
    .from(t).innerJoin(p, and(eq(p.orgId, orgId), eq(p.id, t.planId)))
    .innerJoin(c, and(eq(c.orgId, orgId), eq(c.key, p.key)))
    .where(and(eq(t.orgId, orgId), userId===null?undefined:eq(t.assignedToId, userId), eq(t.done, false))).orderBy(c.startsAt);
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: zone });
  const clock=new Intl.DateTimeFormat("en-US",{timeZone:zone,hour:"numeric",minute:"2-digit"});
  return rows.map(r=>{
    const time=taskTime({startsAt:r.start,endsAt:r.endsAt},r);
    return {...r,due:r.due||fmt.format(time??r.start),time:time?clock.format(time):"",at:+(time??r.start)};
  }).filter(r=>r.due<=through).sort((a,b)=>a.due.localeCompare(b.due)||a.at-b.at);
}
