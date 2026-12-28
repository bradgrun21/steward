import { eventsEnabled, eventsPausedMessage } from "./events-switch";
import { and, eq, asc, inArray, isNull, sql } from "drizzle-orm";
import { schema, type DB } from "@/db";
import type { Session } from "./auth";
import { ACTIVE_STATUSES } from "./constants";
import { isStaff } from "./queries";
import { cleanTabs } from "./tabs";

const { users: u, workOrders: w, eventTasks: t, eventPlans: p, calendarEvents: c } = schema;
export async function roster(db: DB, orgId: string) {
  const people = await db
    .select({ id: u.id, name: u.name, hidden: u.hiddenTabs, role: u.role })
    .from(u)
    .where(and(eq(u.orgId, orgId), eq(u.active, true), isStaff))
    .orderBy(asc(u.name));
  return people.map((person) => ({
    id: person.id,
    name: person.name,
    hidden: person.role === "admin" ? [] : cleanTabs(person.hidden),
  }));
}

export type Change = {
  id: string;
  kind: "order" | "event";
  previous: string | null;
  owner: string;
  shared: boolean;
};
export async function assign(db: DB, session: Session, change: Change): Promise<{ error?: string; ok?: string }> {
  const { org, user, home, hidden } = session;
  const { kind, id, owner, previous } = change;
  if (!eventsEnabled && kind !== "order") return { error: eventsPausedMessage };
  const tab = kind === "event" ? "calendar" : "work-orders";
  if (
    home ||
    user.orgId !== org.id ||
    hidden.includes(tab) ||
    !(user.role === "admin" || (user.role === "staff" && user.canDirect))
  )
    return { error: "You do not have access to make this assignment." };
  if (previous === owner) return { error: "Select a different person." };
  return db.transaction(async (tx) => {
    const [person] = await tx
      .select({ name: u.name, role: u.role, hidden: u.hiddenTabs })
      .from(u)
      .where(and(eq(u.id, owner), eq(u.orgId, org.id), eq(u.active, true), isStaff))
      .for("share");
    if (!person || (person.role === "staff" && person.hidden.includes(tab)))
      return { error: "Choose active staff with access to this work." };
    const stale = { error: "This assignment changed. Refresh and check the current owner." };
    if (kind === "order") {
      const [row] = await tx
        .update(w)
        .set({ assignedToId: owner })
        .where(
          and(
            eq(w.id, id),
            eq(w.orgId, org.id),
            inArray(w.status, ACTIVE_STATUSES),
            previous ? eq(w.assignedToId, previous) : isNull(w.assignedToId),
          ),
        )
        .returning({ id: w.id });
      if (!row) return stale;
      await tx
        .insert(schema.workOrderEvents)
        .values({
          workOrderId: id,
          userId: user.id,
          orgId: org.id,
          type: "assigned",
          body: "Assigned to " + person.name,
        });
    } else {
      const [live] = await tx
        .select({ id: t.id })
        .from(t)
        .innerJoin(p, and(eq(p.id, t.planId), eq(p.orgId, org.id)))
        .innerJoin(c, and(eq(c.orgId, org.id), eq(c.key, p.key)))
        .where(and(eq(t.orgId, org.id), eq(t.id, id)))
        .for("update", { of: t });
      if (!live) return stale;
      if (
        !change.shared &&
        (await tx.$count(
          p,
          and(eq(p.orgId, org.id), sql`(${p.details}->'sharedTasks') @> ${JSON.stringify([id])}::jsonb`),
        ))
      )
        return { error: "This task is now shared. Refresh before assigning across dates." };
      const [row] = await tx
        .update(t)
        .set({ assignedToId: owner })
        .where(
          and(
            eq(t.orgId, org.id),
            eq(t.id, id),
            eq(t.done, false),
            previous ? eq(t.assignedToId, previous) : isNull(t.assignedToId),
          ),
        )
        .returning({ id: t.id });
      if (!row) return stale;
    }
    return { ok: "Assigned to " + person.name + "." };
  });
}
export function visibleRisks<T extends { day: string; end: string; ready: boolean; hidden: boolean }>(
  rows: T[],
  today: string,
) {
  return rows.filter((r) => !r.hidden && !r.ready && r.end >= today);
}
