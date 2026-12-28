import { eventsEnabled, eventsPausedMessage } from "./events-switch";
import { extendSeries } from "./event-series";
import { scheduledBody } from "./scheduled-delivery";
import { cleaningText } from "./scheduled-sms";
import { deliverMail, deliverText, emailSlot, fillLinks } from "./scheduled-outbox";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import { and, asc, eq, gte, inArray, lt, gt } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CalendarEventRow, CleaningDay, CleaningSettings, Organization, SiteMap } from "@/db/schema";
import type { Dot } from "./areas";
import { localNow } from "./brief-rules";
import { addDays, todayIn } from "./dates";
import { localParts, occurrences, parseIcs, zonedToUtc } from "./ics";
import { orgAdmins, sendEmail } from "./notify";
import { matchRooms, plain } from "./room-match";
import { decrypt, encrypt } from "./secrets";
import { sendSmsDetailed } from "./sms";
import { FOOTER, senderName } from "./sms-templates";
import { LEGAL } from "./legal";

const { organizations, locations, calendarEvents, cleaningDays, siteMaps, vendors, roomGroups } = schema;

export const DAYS_BACK = 1;
export const DAYS_AHEAD = 84; // twelve weeks, so future weeks can be planned
export const SEND_HOURS = [5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20] as const;
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const NOTICE_HOURS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const;
/** When admins are asked to review (Friday 9 am unless changed) and when the week-ahead email goes (Sunday 5 pm unless changed). */
export const timing = (s: CleaningSettings | null | undefined) => ({ askDay: s?.askDay ?? 5, askHour: s?.askHour ?? 9, weekDay: s?.weekDay ?? 0, weekHour: s?.weekHour ?? 17 });
/** The Monday of the week this day is in. */
export function mondayOf(day: string): string {
  return addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
}
const MAX_FEED = 5 * 1024 * 1024;

export function dayLabel(day: string, long = false): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: long ? "long" : "short", month: "short", day: "numeric" }).format(new Date(`${day}T12:00:00Z`));
}

export function clock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

/** Tidies a pasted subscribe link. Returns the problem instead when it can't be used. */
export function cleanFeedUrl(raw: string): { url: string } | { error: string } {
  const text = raw.trim().replace(/^webcal:\/\//i, "https://");
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { error: "That doesn't look like a link. Paste the calendar's subscribe (iCal) link, starting with https:// or webcal://." };
  }
  const local = process.env.CALENDAR_ALLOW_LOCAL === "1" && u.hostname === "localhost";
  if (u.protocol !== "https:" && !local) return { error: "The link has to start with https:// or webcal://." };
  if (u.username || u.password) return { error: "Use a link without a username or password in it." };
  return { url: u.toString() };
}

function privateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:");
}

/** Downloads the feed. Only public https addresses are allowed, so the link can't be pointed at the server's own network. */
async function download(url: string): Promise<string> {
  let next = url;
  for (let hop = 0; hop < 4; hop++) {
    const checked = cleanFeedUrl(next);
    if ("error" in checked) throw new Error(checked.error);
    const u = new URL(checked.url);
    if (!(process.env.CALENDAR_ALLOW_LOCAL === "1" && u.hostname === "localhost")) {
      const found = await dns.lookup(u.hostname, { all: true }).catch(() => []);
      if (!found.length) throw new Error("That calendar's address couldn't be found. Check the link.");
      if (found.some((f) => privateAddress(f.address))) throw new Error("That link points at a private network, so it can't be read.");
    }
    const res = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { Accept: "text/calendar, text/plain;q=0.8, */*;q=0.5", "User-Agent": "calendar-reader" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      next = new URL(res.headers.get("location")!, u).toString();
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new Error("The calendar refused the link. Make sure it is the private subscribe link, not the address of the calendar page.");
    if (!res.ok) throw new Error(`The calendar answered with an error (${res.status}). Check the link.`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_FEED) throw new Error("That calendar is too large to read.");
    const text = new TextDecoder().decode(buf);
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("That link opens a web page, not a calendar feed. Look for “Subscribe” or “iCal link” in your calendar's sharing settings.");
    return text;
  }
  throw new Error("That link redirects too many times.");
}

export function feedUrl(s: CleaningSettings): string | null {
  if (!eventsEnabled || !s.feed) return null;
  try {
    return decrypt(s.feed);
  } catch {
    return null;
  }
}
export const sealFeed = (url: string) => encrypt(url);

async function saveSettings(orgId: string, change: (s: CleaningSettings) => CleaningSettings): Promise<CleaningSettings> {
  const db = await getDb();
  const [o] = await db.select({ cleaning: organizations.cleaning }).from(organizations).where(eq(organizations.id, orgId));
  const next = change(o?.cleaning ?? {});
  await db.update(organizations).set({ cleaning: next }).where(eq(organizations.id, orgId));
  return next;
}
export const changeCleaning = saveSettings;

export type SyncResult = { ok: true; events: number; withRooms: number; toCheck: number } | { ok: false; error: string };

/** Re-reads the calendar and works out the rooms for every event from yesterday to three weeks out. */
export async function syncCalendar(org: Pick<Organization, "id" | "timezone" | "cleaning">, feedText?: string): Promise<SyncResult> {
  if (!eventsEnabled) return { ok: false, error: eventsPausedMessage };
  const url = feedUrl(org.cleaning);
  if (!url && feedText === undefined) return { ok: false, error: "No calendar link is saved yet." };
  let text: string;
  try {
    text = feedText ?? (await download(url!));
  } catch (e) {
    const error = e instanceof Error && e.name !== "TimeoutError" ? e.message : "The calendar took too long to answer. It will be tried again within the hour.";
    await saveSettings(org.id, (s) => ({ ...s, syncError: error.slice(0, 300) }));
    return { ok: false, error };
  }
  const db = await getDb();
  const today = todayIn(org.timezone);
  const from = addDays(today, -DAYS_BACK);
  const to = addDays(today, DAYS_AHEAD);
  const occs = occurrences(parseIcs(text), from, to, org.timezone).slice(0, 3000);
  const rooms = await db.select({ id: locations.id, name: locations.name, parentId: locations.parentId, aliases: locations.aliases }).from(locations).where(eq(locations.orgId, org.id));
  const groups = await db.select().from(roomGroups).where(eq(roomGroups.orgId, org.id));
  const known = new Set(rooms.map((r) => r.id));
  const learned = org.cleaning.learned ?? {};
  const lo = zonedToUtc(from, "00:00", org.timezone);
  const old = await db.select().from(calendarEvents).where(and(eq(calendarEvents.orgId, org.id), eq(calendarEvents.manual, false), gte(calendarEvents.endsAt, lo)));
  const byKey = new Map(old.map((e) => [e.key, e]));
  const seen = new Set<string>();
  let withRooms = 0;
  let toCheck = 0;
  for (const o of occs) {
    if (seen.has(o.key)) continue;
    seen.add(o.key);
    const remembered = learned[plain(o.location) || plain(o.title)]?.filter((id) => known.has(id));
    let found = remembered?.length ? { ids: remembered, unsure: [] as string[] } : matchRooms([o.location, o.description], rooms, groups);
    // nothing in the location or notes: the title sometimes names the room ("Gym rental")
    if (!found.ids.length && !found.unsure.length) found = matchRooms([o.title], rooms, groups);
    const facts = { title: o.title, location: o.location, description: o.description, startsAt: o.start, endsAt: o.end, allDay: o.allDay };
    const had = byKey.get(o.key);
    const roomIds = had?.fixed ? had.roomIds.filter((id) => known.has(id)) : found.ids;
    if (had) await db.update(calendarEvents).set({ ...facts, roomIds, unsure: had.fixed ? [] : found.unsure }).where(eq(calendarEvents.id, had.id));
    else await db.insert(calendarEvents).values({ orgId: org.id, key: o.key, ...facts, roomIds, unsure: found.unsure });
    if (roomIds.length) withRooms++;
    else if (!had?.fixed) toCheck++;
  }
  // gone from the calendar: gone from here
  const dropped = old.filter((e) => !seen.has(e.key)).map((e) => e.id);
  if (dropped.length) await db.delete(calendarEvents).where(and(eq(calendarEvents.orgId, org.id), eq(calendarEvents.manual, false), inArray(calendarEvents.id, dropped)));
  await extendSeries(db,org.id,org.timezone);
  await saveSettings(org.id, (s) => ({ ...s, syncedAt: new Date().toISOString(), syncError: null }));
  return { ok: true, events: seen.size, withRooms, toCheck };
}

export type RoomToClean = { id: string; name: string; building: string | null; label: string; events: { title: string; when: string }[]; freeFrom: string; added?: boolean; tasks: string[] };

export const CLEAN_TASKS = ["Floors", "Floor mats", "Trash", "Toilets", "Restock paper products", "Windows", "Mirrors"];
export const MAX_CLEAN_TASKS = 40;
/** The organisation's list of things a room can need, in the order they were added. */
export const cleanOptions = (s: CleaningSettings): string[] => s.tasks ?? CLEAN_TASKS;
/** A room's ticked tasks, in the list's order, without any that were since taken off the list. */
export const roomTasks = (options: string[], ticked: string[] | null | undefined): string[] => options.filter((o) => (ticked ?? []).includes(o));
export type DayPlan = { day: string; rooms: RoomToClean[]; removed: RoomToClean[]; approvedAt: Date | null; toCheck: CalendarEventRow[]; events: CalendarEventRow[] };

export type EventGroup = { key: string; events: { title: string; when: string }[]; rooms: RoomToClean[] };

/** Rooms gathered under the event (or events) that use them, in the order the events come up; rooms added by hand go last. */
export function byEvent(rooms: RoomToClean[]): EventGroup[] {
  const groups = new Map<string, EventGroup>();
  for (const r of rooms) {
    const key = r.added ? "" : r.events.map((e) => `${e.title}|${e.when}`).join("\n");
    const g = groups.get(key) ?? { key, events: r.added ? [] : r.events, rooms: [] };
    g.rooms.push(r);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => Number(!a.key) - Number(!b.key));
}

/** Whether an admin has to approve a day's rooms before they go to the vendor. On unless switched off. */
export const reviewOn = (s: CleaningSettings | null | undefined) => s?.review !== false;

/** The Monday after this day. */
export function nextMonday(day: string): string {
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, ((8 - wd) % 7) || 7);
}

function when(e: CalendarEventRow, day: string, tz: string): { text: string; freeFrom: string; sort: string } {
  if (e.allDay) return { text: "All day", freeFrom: "After the day's events", sort: "99:99" };
  const s = localParts(e.startsAt, tz);
  const en = localParts(e.endsAt, tz);
  const late = en.date > day;
  return {
    text: `${s.date < day ? "From the day before" : clock(s.time)} to ${late ? "past midnight" : clock(en.time)}`,
    freeFrom: late ? "After midnight" : `Free from ${clock(en.time)}`,
    sort: late ? "99:00" : en.time,
  };
}

/** The rooms used on one day, with what was in each and when it is free. */
export async function dayPlan(org: Pick<Organization, "id" | "timezone"> & { cleaning?: CleaningSettings }, day: string): Promise<DayPlan> {
  const db = await getDb();
  const lo = zonedToUtc(day, "00:00", org.timezone);
  const hi = zonedToUtc(addDays(day, 1), "00:00", org.timezone);
  const [events, locs, [row]] = await Promise.all([
    db.select().from(calendarEvents).where(and(eq(calendarEvents.orgId, org.id), lt(calendarEvents.startsAt, hi), gt(calendarEvents.endsAt, lo))).orderBy(asc(calendarEvents.startsAt)),
    db.select({ id: locations.id, name: locations.name, parentId: locations.parentId, cleanTasks: locations.cleanTasks }).from(locations).where(eq(locations.orgId, org.id)),
    db.select().from(cleaningDays).where(and(eq(cleaningDays.orgId, org.id), eq(cleaningDays.day, day))),
  ]);
  const byId = new Map(locs.map((l) => [l.id, l]));
  // callers that pass a cut-down organisation get the list looked up here
  const settings = org.cleaning ?? (await db.select({ c: organizations.cleaning }).from(organizations).where(eq(organizations.id, org.id)))[0]?.c ?? {};
  const options = cleanOptions(settings);
  const rooms = new Map<string, RoomToClean & { sort: string }>();
  for (const e of events) {
    const w = when(e, day, org.timezone);
    for (const id of e.roomIds) {
      const l = byId.get(id);
      if (!l) continue;
      const building = l.parentId ? (byId.get(l.parentId)?.name ?? null) : null;
      const r = rooms.get(id) ?? { id, name: l.name, building, label: building ? `${building} › ${l.name}` : l.name, events: [], freeFrom: "", sort: "", tasks: roomTasks(options, l.cleanTasks) };
      r.events.push({ title: e.title, when: w.text });
      if (w.sort >= r.sort) {
        r.sort = w.sort;
        r.freeFrom = w.freeFrom;
      }
      rooms.set(id, r);
    }
  }
  // what staff changed: suggested rooms taken off, and rooms added by hand
  const off = new Set(row?.removed ?? []);
  const removed = [...rooms.values()].filter((r) => off.has(r.id));
  for (const id of off) rooms.delete(id);
  for (const id of row?.added ?? []) {
    const l = byId.get(id);
    if (!l || rooms.has(id)) continue;
    const building = l.parentId ? (byId.get(l.parentId)?.name ?? null) : null;
    rooms.set(id, { id, name: l.name, building, label: building ? `${building} › ${l.name}` : l.name, events: [], freeFrom: "Added by staff", sort: "", added: true, tasks: roomTasks(options, l.cleanTasks) });
  }
  const byLabel = (a: RoomToClean, b: RoomToClean) => a.label.localeCompare(b.label, undefined, { numeric: true });
  return {
    day,
    removed: removed.sort(byLabel),
    approvedAt: row?.approvedAt ?? null,
    rooms: [...rooms.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    toCheck: events.filter((e) => !e.roomIds.length && !e.fixed),
    events,
  };
}

export type DayCount = { day: string; rooms: number; toCheck: number; approved: boolean };

/** Room counts for a run of days in one go, for the weeks table. */
export async function rangeCounts(org: Pick<Organization, "id" | "timezone">, from: string, days: number): Promise<DayCount[]> {
  const db = await getDb();
  const to = addDays(from, days);
  const [events, locs, rows] = await Promise.all([
    db.select({ startsAt: calendarEvents.startsAt, endsAt: calendarEvents.endsAt, roomIds: calendarEvents.roomIds, fixed: calendarEvents.fixed }).from(calendarEvents).where(and(eq(calendarEvents.orgId, org.id), lt(calendarEvents.startsAt, zonedToUtc(to, "00:00", org.timezone)), gt(calendarEvents.endsAt, zonedToUtc(from, "00:00", org.timezone)))),
    db.select({ id: locations.id }).from(locations).where(eq(locations.orgId, org.id)),
    db.select().from(cleaningDays).where(and(eq(cleaningDays.orgId, org.id), gte(cleaningDays.day, from), lt(cleaningDays.day, to))),
  ]);
  const real = new Set(locs.map((l) => l.id));
  return Array.from({ length: days }, (_, i) => {
    const day = addDays(from, i);
    const lo = zonedToUtc(day, "00:00", org.timezone);
    const hi = zonedToUtc(addDays(day, 1), "00:00", org.timezone);
    const row = rows.find((r) => r.day === day);
    const ids = new Set<string>();
    let toCheck = 0;
    for (const e of events) {
      if (!(e.startsAt < hi && e.endsAt > lo)) continue;
      if (!e.roomIds.length && !e.fixed) toCheck++;
      for (const id of e.roomIds) if (real.has(id)) ids.add(id);
    }
    for (const id of row?.removed ?? []) ids.delete(id);
    for (const id of row?.added ?? []) if (real.has(id)) ids.add(id);
    return { day, rooms: ids.size, toCheck, approved: !!row?.approvedAt };
  });
}

export type ShadedMap = { map: SiteMap; areas: { id: string; name: string; dots: Dot[] }[] };

/** The map pictures that show any of these rooms, each with the rooms to shade. */
export async function mapsFor(orgId: string, roomIds: string[]): Promise<{ maps: ShadedMap[]; notDrawn: string[] }> {
  if (!roomIds.length) return { maps: [], notDrawn: [] };
  const db = await getDb();
  const rows = await db.select().from(locations).where(and(eq(locations.orgId, orgId), inArray(locations.id, roomIds)));
  const drawn = rows.filter((r) => r.areaMapId && r.area);
  const mapIds = [...new Set(drawn.map((r) => r.areaMapId!))];
  const pictures = mapIds.length ? await db.select().from(siteMaps).where(and(eq(siteMaps.orgId, orgId), inArray(siteMaps.id, mapIds))).orderBy(asc(siteMaps.name)) : [];
  return {
    maps: pictures.map((map) => ({ map, areas: drawn.filter((r) => r.areaMapId === map.id).map((r) => ({ id: r.id, name: r.name, dots: r.area! })) })),
    notDrawn: rows.filter((r) => !(r.areaMapId && r.area)).map((r) => r.id),
  };
}

/** The vendor's page for a day, made the first time it is needed. */
export async function ensureDay(orgId: string, day: string): Promise<CleaningDay> {
  const db = await getDb();
  const find = async () => (await db.select().from(cleaningDays).where(and(eq(cleaningDays.orgId, orgId), eq(cleaningDays.day, day))))[0];
  const had = await find();
  if (had) return had;
  await db.insert(cleaningDays).values({ orgId, day, token: crypto.randomBytes(24).toString("base64url") }).onConflictDoNothing();
  return (await find())!;
}

export async function loadDay(token: string): Promise<{ row: CleaningDay; org: Organization } | null> {
  if (!eventsEnabled) return null;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const db = await getDb();
  const [r] = await db.select({ row: cleaningDays, org: organizations }).from(cleaningDays).innerJoin(organizations, eq(organizations.id, cleaningDays.orgId)).where(eq(cleaningDays.token, token));
  return r ?? null;
}

export const dayLink = (base: string, token: string) => `${base}/c/${token}`;

export type Sent = { texted: boolean; emailed: boolean; problems: string[]; rooms: number };

function roomSummary(n: number) {
  return n ? `${n} room${n === 1 ? "" : "s"} to clean` : "no rooms to clean";
}

/** Previews use the same content as delivery. Only a send creates private day links. */
export function cleaningDayEmail(org: Organization, day: string, plan: DayPlan) {
  const n = plan.rooms.length;
  const lines = [`Cleaning list for ${org.name}, ${dayLabel(day, true)}`, "", n ? `${n} room${n === 1 ? "" : "s"}:` : "No rooms are on the calendar for this day.", ""];
  for (const r of plan.rooms) {
    lines.push(r.events.length ? `- ${r.label}: ${r.events.map((e) => `${e.title} (${e.when})`).join("; ")}. ${r.freeFrom}.` : `- ${r.label}`);
    if (r.tasks.length) lines.push(`  Cleaning: ${r.tasks.join(", ")}`);
  }
  lines.push("", "Map and list, where you can tick rooms off as you go: [link 1]");
  return { subject: `Cleaning list for ${dayLabel(day)}: ${roomSummary(n)}`, text: lines.join("\n") };
}

export async function cleaningWeekEmail(org: Organization, from: string) {
  const lines = [`The week ahead at ${org.name}: rooms to clean, ${dayLabel(from)} to ${dayLabel(addDays(from, 6))}`, "", "This is the plan as of today. Each day's link always shows the latest.", ""];
  let total = 0;
  for (let i = 0; i < 7; i++) {
    const day = addDays(from, i);
    const plan = await dayPlan(org, day);
    total += plan.rooms.length;
    lines.push(`${dayLabel(day, true)}: ${plan.rooms.length ? `${plan.rooms.length} room${plan.rooms.length === 1 ? "" : "s"}` : "nothing to clean"}`);
    for (const r of plan.rooms) lines.push(`  - ${r.label}${r.added ? "" : ` (${r.freeFrom.toLowerCase()})`}${r.tasks.length ? `: ${r.tasks.join(", ")}` : ""}`);
    lines.push(`  [link ${i + 1}]`, "");
  }
  return { subject: `Week ahead: ${total} room cleaning${total === 1 ? "" : "s"} at ${org.name}`, text: lines.join("\n") };
}

const emailFailed = "The email didn't go (email isn't set up, or it was refused).";

/** A scheduled send can target just one channel. Sending by hand uses live defaults. */
export async function sendDay(org: Organization, day: string, base: string, scheduled = false, only?: "email" | "sms"): Promise<Sent> {
  if (!eventsEnabled) return { texted: false, emailed: false, problems: [eventsPausedMessage], rooms: 0 };
  const db = await getDb();
  const out: Sent = { texted: false, emailed: false, problems: [], rooms: 0 };
  const vendorId = org.cleaning.vendorId;
  const [v] = vendorId ? await db.select().from(vendors).where(and(eq(vendors.id, vendorId), eq(vendors.orgId, org.id))) : [];
  if (!v) return { ...out, problems: ["Choose the cleaning vendor first."] };
  if (only === "sms" && !v.phone) return { ...out, problems: [`${v.name} has no mobile number saved.`] };
  if (only === "email" && !v.email) return { ...out, problems: [`${v.name} has no email address saved.`] };
  const plan = await dayPlan(org, day);
  out.rooms = plan.rooms.length;
  const row = await ensureDay(org.id, day);
  const link = dayLink(base, row.token);
  if (only !== "email" && v.phone && v.smsConsentAt) {
    const original = `${senderName(org, LEGAL.brand)}: Cleaning list for ${dayLabel(day)}: ${roomSummary(out.rooms)}. Map and list: ${link} ${FOOTER}`;
    const template = cleaningText(org, day, v, out.rooms);
    const context = { orgId: org.id, vendorId: v.id };
    const r = scheduled
      ? await deliverText(org.id, day, template.id, v.phone, await scheduledBody(org.id, template, link, original), context, link)
      : await sendSmsDetailed(v.phone, original, context);
    if (r.ok) out.texted = true;
    else if (r.reason) out.problems.push(`The text didn't go: ${r.reason}`);
  } else if (only !== "email" && v.phone) out.problems.push(`${v.name} hasn't agreed to texts yet, so no text was sent.`);
  if (only !== "sms" && v.email) {
    const original = cleaningDayEmail(org, day, plan);
    if (scheduled) {
      const slot = emailSlot(org.id, "day", day, [v.email], v.id);
      const result = await deliverMail(org.id, slot, original, [link]);
      out.emailed = result.emailed > 0;
      out.problems.push(...result.problems);
    } else if (await sendEmail({ to: v.email, ...fillLinks(original, [link]) })) out.emailed = true;
    else out.problems.push(emailFailed);
  }
  if (!v.phone && !v.email) out.problems.push(`${v.name} has no mobile number or email address saved.`);
  // sending a day by hand is the same as approving it
  if (out.texted || out.emailed) await db.update(cleaningDays).set({ sentAt: new Date(), approvedAt: row.approvedAt ?? new Date() }).where(eq(cleaningDays.id, row.id));
  return out;
}

/** The week-ahead email: seven days of rooms, each day with its own link. */
export async function sendWeek(org: Organization, base: string, from = addDays(todayIn(org.timezone), 1), scheduled = false): Promise<{ emailed: boolean; problem: string | null }> {
  if (!eventsEnabled) return { emailed: false, problem: eventsPausedMessage };
  const db = await getDb();
  const vendorId = org.cleaning.vendorId;
  const [v] = vendorId ? await db.select().from(vendors).where(and(eq(vendors.id, vendorId), eq(vendors.orgId, org.id))) : [];
  if (!v?.email) return { emailed: false, problem: v ? `${v.name} has no email address saved.` : "Choose the cleaning vendor first." };
  const original = await cleaningWeekEmail(org, from);
  const links: string[] = [];
  for (let i = 0; i < 7; i++) {
    const row = await ensureDay(org.id, addDays(from, i));
    links.push(dayLink(base, row.token));
  }
  if (scheduled) {
    const slot = emailSlot(org.id, "week", from, [v.email], v.id);
    const result = await deliverMail(org.id, slot, original, links);
    return { emailed: result.emailed > 0, problem: result.problems.join(" ") || null };
  }
  const emailed = await sendEmail({ to: v.email, ...fillLinks(original, links) });
  return { emailed, problem: emailed ? null : emailFailed };
}

/** Marks days as looked over by an admin. */
export async function approveDays(orgId: string, days: string[]): Promise<void> {
  if (!eventsEnabled) return;
  const db = await getDb();
  for (const day of days) {
    const row = await ensureDay(orgId, day);
    if (!row.approvedAt) await db.update(cleaningDays).set({ approvedAt: new Date() }).where(eq(cleaningDays.id, row.id));
  }
}

async function approvedAll(orgId: string, days: string[]): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select({ day: cleaningDays.day, approvedAt: cleaningDays.approvedAt }).from(cleaningDays).where(and(eq(cleaningDays.orgId, orgId), inArray(cleaningDays.day, days)));
  return days.every((d) => rows.some((r) => r.day === d && r.approvedAt));
}

/** Use the same ordered set for preview, override identity and delivery. */
export async function reviewRecipients(orgId: string): Promise<{ name: string; email: string }[]> {
  return orgAdmins(orgId);
}

/** Unscheduled notices about a cleaning list that was held for approval. */
async function askAdmins(org: Organization, subject: string, lines: string[]): Promise<void> {
  for (const a of await reviewRecipients(org.id)) await sendEmail({ to: a.email, subject, text: lines.join("\n") });
}

export async function cleaningReviewEmail(org: Organization, monday: string) {
  const lines = [`Next week's cleaning list at ${org.name} is ready for you to look over before it goes to the vendor.`, ""];
  for (let i = 0; i < 7; i++) {
    const p = await dayPlan(org, addDays(monday, i));
    lines.push(`${dayLabel(p.day, true)}: ${p.rooms.length ? `${p.rooms.length} room${p.rooms.length === 1 ? "" : "s"}` : "nothing to clean"}${p.toCheck.length ? `, ${p.toCheck.length} event${p.toCheck.length === 1 ? "" : "s"} to check` : ""}`);
  }
  lines.push("", "Add or remove rooms, then approve: [link 1]");
  return { subject: "Next week's cleaning is ready to look over", text: lines.join("\n") };
}

export async function sendReview(org: Organization, monday: string, base: string): Promise<{ emailed: boolean; problem: string | null }> {
  if (!eventsEnabled) return { emailed: false, problem: eventsPausedMessage };
  const admins = await reviewRecipients(org.id);
  if (!admins.length) return { emailed: false, problem: "No admin email addresses are available." };
  const slot = emailSlot(org.id, "review", monday, admins.map((a) => a.email));
  const original = await cleaningReviewEmail(org, monday);
  const result = await deliverMail(org.id, slot, original, [`${base}/cleaning/review?from=${monday}`]);
  return { emailed: result.emailed > 0, problem: result.problems.join(" ") || null };
}

/** Run every ten minutes: re-reads calendars hourly, asks admins to look over next week, and sends the day's list and the week-ahead when due. Returns what went wrong. */
export async function cleaningIfDue(base: string): Promise<{ calendar: string[]; sending: string[] }> {
  if (!eventsEnabled) return { calendar: [], sending: [] };
  const db = await getDb();
  const calendar: string[] = [];
  const sending: string[] = [];
  for (const org of await db.select().from(organizations)) {
    const s = org.cleaning ?? {};
    if (!s.feed) continue;
    try {
      if (!s.syncedAt || Date.now() - new Date(s.syncedAt).getTime() > 55 * 60 * 1000) {
        const read = await syncCalendar(org);
        if (!read.ok) calendar.push(`${org.name}: ${read.error}`);
      }
      const now = localNow(org.timezone);
      const weekday = new Date(`${now.date}T12:00:00Z`).getUTCDay();
      const review = reviewOn(s);
      const monday = nextMonday(now.date);
      const reviewLink = `${base}/cleaning/review`;
      const tm = timing(s);
      const iso = (d: number) => d || 7;
      const askDue = iso(weekday) > iso(tm.askDay) || (weekday === tm.askDay && now.hour >= tm.askHour);
      // next week is ready to look over
      if (review && base && s.vendorId && (s.auto || s.weekly) && askDue && s.weekAskedFor !== monday && !(await approvedAll(org.id, Array.from({ length: 7 }, (_, i) => addDays(monday, i))))) {
        await saveSettings(org.id, (c) => ({ ...c, weekAskedFor: monday }));
        const { problem } = await sendReview(org, monday, base);
        if (problem) sending.push(`${org.name}: asking for approval of next week's cleaning: ${problem}`);
      }
      if (s.auto && s.vendorId && base && s.daySentOn !== now.date && now.hour >= (s.hour ?? 7) && now.hour < 22) {
        if (review && !(await approvedAll(org.id, [now.date]))) {
          // held until an admin approves it; they are told once
          if (s.dayHeldOn !== now.date) {
            await saveSettings(org.id, (c) => ({ ...c, dayHeldOn: now.date }));
            await askAdmins(org, "Today's cleaning list is waiting for your approval", [`Today's cleaning list at ${org.name} hasn't been approved, so it hasn't gone to the vendor.`, "", `Approve it here and it goes within ten minutes: ${reviewLink}?week=this`]);
          }
        } else {
          await saveSettings(org.id, (c) => ({ ...c, daySentOn: now.date }));
          const [fresh] = await db.select().from(organizations).where(eq(organizations.id, org.id));
          const out = await sendDay(fresh, now.date, base, true);
          // one way of reaching the vendor is enough; no way at all is a problem
          if (!out.texted && !out.emailed && out.problems.length) sending.push(`${org.name}: today's cleaning list: ${out.problems.join(" ")}`);
        }
      }
      if (s.weekly && s.vendorId && base && weekday === tm.weekDay && now.hour >= tm.weekHour && now.hour < 22 && s.weekSentOn !== now.date && s.weekSentFor !== monday) {
        if (review && !(await approvedAll(org.id, Array.from({ length: 7 }, (_, i) => addDays(monday, i))))) {
          if (s.weekRemindedFor !== monday) {
            await saveSettings(org.id, (c) => ({ ...c, weekRemindedFor: monday }));
            await askAdmins(org, "Next week's cleaning still needs your approval", [`The week-ahead email to the cleaning vendor is on hold until next week's rooms are approved.`, "", `Approve here and it is sent straight away: ${reviewLink}`]);
          }
        } else {
          await saveSettings(org.id, (c) => ({ ...c, weekSentOn: now.date, weekSentFor: monday }));
          const { problem } = await sendWeek(org, base, monday, true);
          if (problem) sending.push(`${org.name}: next week's cleaning list: ${problem}`);
        }
      }
    } catch (e) {
      console.error("Cleaning schedule failed for", org.id, e);
      sending.push(`${org.name}: ${(e as Error).message}`);
    }
  }
  return { calendar, sending };
}
