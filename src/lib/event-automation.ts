import { and, eq, inArray, or } from "drizzle-orm";
import { isStaff } from "./queries";
import { schema, type DB } from "@/db";
import type { EventPlan } from "@/db/schema";
import type { Step } from "./event-timing";

// The plan is locked by the caller. Preserve completed jobs, local edits
// and linked Asana work when applying a schedule again.
export async function addSteps(tx: DB, plan: EventPlan, steps: Step[]) {
  const { eventTasks: t, users: u } = schema;
  const { orgId, id: planId } = plan;
  const owners = steps.flatMap(s => s.owner ? [s.owner] : []);
  const allowed = owners.length ? await tx.select({ id: u.id, role: u.role, hidden: u.hiddenTabs }).from(u)
    .where(and(eq(u.orgId, orgId), eq(u.active, true), isStaff, inArray(u.id, owners))) : [];
  const tasks = await tx.select().from(t).where(and(eq(t.orgId, orgId), or(eq(t.planId, planId), inArray(t.id, plan.details.sharedTasks ?? []))));
  const normalize = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();
  const existing = new Set(tasks.map(t => t.teardown + normalize(t.title)));
  const rows = steps.flatMap(s => {
    const name = s.teardown + normalize(s.title);
    if (existing.has(name) || tasks.some(t => t.scheduleKey === s.key)) return [];
    existing.add(name);
    return [{
      orgId, planId, title: s.title, teardown: s.teardown, scheduleKey: s.key, relativeMinutes: s.minutes,
      assignedToId: allowed.some(u => u.id === s.owner && (u.role !== "staff" || !u.hidden.includes("calendar"))) ? s.owner : null
    }];
  });
  if (rows.length) await tx.insert(t).values(rows).onConflictDoNothing();
}
