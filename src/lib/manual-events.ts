import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { addDays, isValidDate } from "./dates";
import { snapshot } from "./event-plans";
import { zonedToUtc } from "./ics";

export function clockTime(d: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}

export type EventInput = {
  count?: number; interval?: number;
  title: string; date: string; start: string; end: string; allDay: boolean; overnight: boolean;
  location: string; campus: string; description: string;
};

export async function saveManual(db: DB, org: { id: string; timezone: string }, id: string | null, input: EventInput): Promise<{ planId: string; error?: never } | { error: string; planId?: never }> {
  const { date, allDay, overnight, campus, location, description } = input;
  const title = input.title.trim();
  if (!title) return { error: "Give the event a name." };
  if (!isValidDate(date) || addDays(date, 0) !== date) return { error: "Choose a valid date." };
  const start = allDay ? "00:00" : input.start;
  const end = allDay ? "00:00" : input.end;
  if (![start, end].every(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) return { error: "Choose start and end times." };
  const count = input.count ?? 1, interval = input.interval ?? 7;
  if (!Number.isInteger(count) || count < 1 || count > 52 || ![1, 7, 14].includes(interval) || id && count !== 1) return { error: "Choose 1 to 52 occurrences." };
  const series = "manual:" + randomUUID();
  const dates: Pick<typeof schema.calendarEvents.$inferInsert,"startsAt"|"endsAt"|"title"|"location"|"description"|"allDay">[] = [];
  for (let i = 0; i < count; i++) {
    const day = addDays(date, i * interval);
    const endDay = allDay || overnight ? addDays(day, 1) : day;
    const startsAt = zonedToUtc(day, start, org.timezone), endsAt = zonedToUtc(endDay, end, org.timezone);
    if (clockTime(startsAt, org.timezone) !== start || clockTime(endsAt, org.timezone) !== end)
      return { error: "That time falls in a daylight saving change on " + day + ". Choose a different time." };
    if (endsAt <= startsAt) return { error: "End after the start time or choose Ends next day." };
    dates.push({ title, startsAt, endsAt, allDay, location, description });
  }
  const values = dates[0];
  const orgId = org.id;
  const { calendarEvents: c, eventPlans: p } = schema;
  return db.transaction(async tx => {
    if (!id) {
      const rows = await tx.insert(c).values(dates.map((v, i) => ({ ...v, orgId, key: count === 1 ? series : series + "|" + i, manual: true, fixed: true }))).returning();
      const plans = await tx.insert(p).values(rows.map(e => ({ orgId, ...snapshot(e), details: { campus } }))).returning();
      return { planId: plans.find(x => x.key === (count === 1 ? series : series + "|0"))!.id };
    }
    const [event] = await tx.update(c).set(values).where(and(eq(c.orgId, orgId), eq(c.id, id), eq(c.manual, true))).returning();
    if (!event) return { error: "This manual event is unavailable." };
    const owned = and(eq(p.orgId, orgId), eq(p.key, event.key));
    const [plan] = await tx.select().from(p).where(owned).for("update");
    if (!plan) throw new Error("Manual event is missing its plan");
    await tx.update(p).set({ ...snapshot(event), details: { ...plan.details, campus } }).where(owned);
    return { planId: plan.id };
  });
}
