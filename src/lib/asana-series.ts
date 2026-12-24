import { createHash } from "node:crypto";
import { and, eq, isNull, inArray } from "drizzle-orm";
import { schema, type DB } from "@/db";
import type {
  AsanaConnection,
  AsanaData,
  AsanaItem,
  CalendarEventRow,
  SeriesPayload,
} from "@/db/schema";
import { addDays, daysBetween, isValidDate } from "./dates";
import { campusFor, eventDay } from "./event-rules";
import { seriesId, SeriesError } from "./event-series";

const {
  asanaItems: items,
  eventRules: rules,
  eventTasks: tasks,
  eventPlans: plans,
  calendarEvents: events,
} = schema;
type Mapping = NonNullable<Extract<SeriesPayload, { kind: "task" }>["asana"]>;
const normalize = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, " ");
function site(data: AsanaData) {
  return ["mission", "edinburg"].filter((s) =>
    new RegExp("\\b" + s + "\\b", "i").test(data.title + " " + data.notes),
  );
}

// Asana gives the next task a new GID. Keep only a fingerprint of the owner's
// approved criteria on the calendar rule, never the private inbox description.
function signature(c: AsanaConnection, data: AsanaData, legacy: boolean) {
  const projects = legacy ? data.projects.map(normalize) : data.projectIds;
  if (
    !projects ||
    projects.some((p) => !p) ||
    projects.length !== data.projects.length
  )
    return "";
  const person = projects.length
    ? ""
    : legacy
      ? normalize(data.assignee)
      : data.assigneeId;
  if (!projects.length && !person) return "";
  return createHash("sha256")
    .update(
      JSON.stringify([
        c.workspace,
        c.actor,
        c.owner,
        normalize(data.title),
        [...projects].sort(),
        person,
        site(data),
      ]),
    )
    .digest("hex");
}

export function mappingFor(
  c: AsanaConnection,
  data: AsanaData,
  event: CalendarEventRow,
  zone: string,
  override?: string,
): Mapping {
  if (!data.due || !isValidDate(data.due))
    throw new SeriesError(
      "Set an Asana due date before enabling automatic links.",
    );
  const legacy = !data.projectIds;
  const key = signature(c, data, legacy);
  if (!key)
    throw new SeriesError(
      "Automatic links need an Asana project or assignee. Refresh the task or turn off automatic links.",
    );
  const campus = campusFor(override, [], event.location, event.title);
  const sites = site(data);
  if (
    sites.length > 1 ||
    (sites.length &&
      ["mission", "edinburg"].includes(normalize(campus)) &&
      !sites.includes(normalize(campus)))
  )
    throw new SeriesError("Check the campus before enabling automatic links.");
  return {
    signature: key,
    legacy,
    anchor: event.key,
    firstDay: eventDay(event.startsAt, zone),
    campus,
    offset: daysBetween(eventDay(event.startsAt, zone), data.due),
  };
}

export function sameSource(c: AsanaConnection, data: AsanaData, rule: Mapping) {
  return signature(c, data, rule.legacy) === rule.signature;
}

// Only attach to an already planned independent task. This pass never creates
// work, revives removed dates, or publishes incoming notes or comments.
export async function reconcileSeries(
  db: DB,
  c: AsanaConnection,
  zone: string,
  seen: Set<string>,
) {
  if (!seen.size) return 0;
  return db.transaction(async (tx) => {
    const { orgId } = c;
    const conn = schema.asanaConnections;
    const [current] = await tx
      .select({ id: conn.orgId })
      .from(conn)
      .where(
        and(
          eq(conn.orgId, orgId),
          eq(conn.revision, c.revision),
          eq(conn.owner, c.owner),
        ),
      )
      .for("share");
    if (!current) return 0;
    const active = (
      await tx
        .select()
        .from(rules)
        .where(eq(rules.orgId, orgId))
        .orderBy(rules.id)
        .for("share")
    ).flatMap((r) => {
      const x = r.payload;
      return x.kind === "task" && !x.shared && x.asana
        ? [{ series: r.series, source: x.id, map: x.asana }]
        : [];
    });
    if (!active.length) return 0;
    const pending = await tx
      .select()
      .from(items)
      .where(
        and(
          eq(items.orgId, orgId),
          eq(items.workspace, c.workspace),
          inArray(items.gid, [...seen]),
          eq(items.dismissed, false),
          isNull(items.taskId),
          isNull(items.approval),
        ),
      )
      .orderBy(items.id)
      .for("update");
    const candidates = pending.filter(
      (row) =>
        !row.data.completed &&
        active.some((a) => sameSource(c, row.data, a.map)),
    );
    if (!candidates.length) return 0;
    const calendar = await tx
      .select({ event: events, plan: plans.id, details: plans.details })
      .from(events)
      .leftJoin(plans, and(eq(plans.orgId, orgId), eq(plans.key, events.key)))
      .where(and(eq(events.orgId, orgId), eq(events.manual, false)))
      .for("share", { of: events });
    const relevant = new Set(active.map((a) => a.series));
    const dates = calendar
      .filter((row) => relevant.has(seriesId(row.event)))
      .map((row) => ({
        ...row,
        series: seriesId(row.event),
        day: eventDay(row.event.startsAt, zone),
      }));
    const roots = await tx
      .select({ task: tasks.id, key: plans.key, approval: items.approval })
      .from(tasks)
      .innerJoin(plans, and(eq(plans.id, tasks.planId), eq(plans.orgId, orgId)))
      .innerJoin(
        items,
        and(
          eq(items.taskId, tasks.id),
          eq(items.orgId, orgId),
          eq(items.workspace, c.workspace),
        ),
      )
      .where(
        and(
          eq(tasks.orgId, orgId),
          inArray(
            tasks.id,
            active.map((a) => a.source),
          ),
        ),
      );
    const proposals = new Map<
      string,
      { item: AsanaItem; plan: string; source: string; notes: string }[]
    >();
    let review = 0;
    for (const item of candidates) {
      const matches = active.filter((a) => sameSource(c, item.data, a.map));
      if (!matches.length) continue;
      review++;
      const due = item.data.due;
      if (matches.length !== 1 || !due || !isValidDate(due)) continue;
      const { series, map, source } = matches[0];
      const root = roots.find((r) => r.task === source && r.key === map.anchor);
      if (!root?.approval || root.approval.by !== c.owner) continue;
      const day = addDays(due, -map.offset);
      if (day <= map.firstDay) continue;
      const possible = dates.filter(
        (d) => d.series === series && d.day === day,
      );
      if (possible.length !== 1) continue;
      const { event, plan, details } = possible[0];
      if (
        !plan ||
        details?.facilitiesHidden ||
        campusFor(details?.campus, [], event.location, event.title) !==
          map.campus
      )
        continue;
      const key = plan + ":" + source;
      const list = proposals.get(key) ?? [];
      list.push({ item, plan, source, notes: root.approval.notes });
      proposals.set(key, list);
    }
    for (const group of proposals.values()) {
      if (group.length !== 1) continue;
      const [{ item, plan, source, notes }] = group;
      const [task] = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.orgId, orgId),
            eq(tasks.planId, plan),
            eq(tasks.copiedFrom, source),
          ),
        )
        .for("update");
      if (!task || (await tx.$count(items, eq(items.taskId, task.id))))
        continue;
      await tx
        .update(items)
        .set({
          taskId: task.id,
          dismissed: true,
          approval: {
            kind: "event",
            id: plan,
            by: c.owner,
            at: new Date().toISOString(),
            autoLinked: true,
            title: task.title,
            notes,
          },
        })
        .where(
          and(
            eq(items.orgId, orgId),
            eq(items.id, item.id),
            isNull(items.taskId),
          ),
        );
      review--;
    }
    return review;
  });
}
