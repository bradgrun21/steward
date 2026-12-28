"use server";

import { eventsEnabled, eventsPausedMessage } from "@/lib/events-switch";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin, requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { CLEAN_TASKS, DAYS_AHEAD, MAX_CLEAN_TASKS, NOTICE_HOURS, cleanOptions, SEND_HOURS, approveDays, changeCleaning, cleanFeedUrl, dayLabel, dayPlan, ensureDay, loadDay, sealFeed, sendDay, sendWeek, syncCalendar } from "@/lib/cleaning";
import { addDays, isValidDate, todayIn } from "@/lib/dates";
import { int, rateLimited, str, type ActionState } from "@/lib/form";
import { parseAliases, plain } from "@/lib/room-match";

const { organizations, vendors, locations, calendarEvents, cleaningDays, roomGroups } = schema;
const UUID = /^[0-9a-f-]{36}$/;

const readOut = (r: Awaited<ReturnType<typeof syncCalendar>>): ActionState =>
  r.ok
    ? { ok: `Read ${r.events} event${r.events === 1 ? "" : "s"} for the next ${DAYS_AHEAD / 7} weeks: ${r.withRooms} with rooms found${r.toCheck ? `, ${r.toCheck} to check` : ""}.` }
    : { error: r.error };

export async function saveCleaning(_prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireAdmin();
  const db = await getDb();
  const link = str(fd, "feed", 1000);
  let feed: string | undefined;
  if (link) {
    const c = cleanFeedUrl(link);
    if ("error" in c) return { error: c.error };
    feed = sealFeed(c.url);
  }
  const vendorId = str(fd, "vendorId");
  const [v] = UUID.test(vendorId) ? await db.select({ id: vendors.id }).from(vendors).where(and(eq(vendors.id, vendorId), eq(vendors.orgId, org.id))) : [];
  const auto = fd.get("auto") === "on";
  const weekly = fd.get("weekly") === "on";
  if ((auto || weekly) && !v) return { error: "Choose the cleaning vendor to send it to." };
  const hour = int(fd, "hour");
  const day7 = (k: string, d: number) => { const n = int(fd, k); return n !== null && n >= 0 && n <= 6 ? n : d; };
  const hourOf = (k: string, d: number) => { const n = int(fd, k); return NOTICE_HOURS.find((h) => h === n) ?? d; };
  const next = await changeCleaning(org.id, (s) => ({ ...s, ...(feed ? { feed, syncedAt: undefined, syncError: null } : {}), vendorId: v?.id ?? null, auto, weekly, review: fd.get("review") === "on", askDay: day7("askDay", 5), askHour: hourOf("askHour", 9), weekDay: day7("weekDay", 0), weekHour: hourOf("weekHour", 17), hour: SEND_HOURS.find((h) => h === hour) ?? 7 }));
  revalidatePath("/", "layout");
  if (!feed) return { ok: "Saved" };
  const r = await syncCalendar({ id: org.id, timezone: org.timezone, cleaning: next });
  revalidatePath("/", "layout");
  return r.ok ? { ok: `Saved. ${readOut(r)?.ok ?? ""}` } : { error: `Saved, but the calendar couldn't be read. ${r.error}` };
}

export async function disconnectCalendar(_prev: ActionState): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireAdmin();
  const db = await getDb();
  await changeCleaning(org.id, (s) => ({ ...s, feed: undefined, auto: false, weekly: false, syncedAt: undefined, syncError: null }));
  await db.delete(calendarEvents).where(and(eq(calendarEvents.orgId, org.id), eq(calendarEvents.manual, false)));
  revalidatePath("/", "layout");
  return { ok: "Calendar disconnected" };
}

export async function readCalendarNow(_prev: ActionState): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireTab("calendar");
  if (await rateLimited(`calendar:${org.id}`, 12, 60 * 60 * 1000)) return { error: "It has been read a lot this hour. It re-reads on its own every hour." };
  const db = await getDb();
  const [fresh] = await db.select().from(organizations).where(eq(organizations.id, org.id));
  const r = await syncCalendar(fresh);
  revalidatePath("/", "layout");
  return readOut(r);
}

/** A person says which rooms an event uses (or that none need cleaning). A re-read of the calendar keeps it. */
export async function setEventRooms(eventId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireTab("calendar");
  if (!UUID.test(eventId)) return { error: "That event is no longer on the calendar." };
  const db = await getDb();
  const [e] = await db.select().from(calendarEvents).where(and(eq(calendarEvents.id, eventId), eq(calendarEvents.orgId, org.id)));
  if (!e) return { error: "That event is no longer on the calendar." };
  const none = fd.get("none") === "1";
  // ticking a group ticks every room in it
  const groupIds = none ? [] : fd.getAll("group").map(String).filter((id) => UUID.test(id));
  const fromGroups = groupIds.length ? (await db.select().from(roomGroups).where(eq(roomGroups.orgId, org.id))).filter((g) => groupIds.includes(g.id)).flatMap((g) => g.roomIds) : [];
  const picked = none ? [] : [...new Set([...fd.getAll("room").map(String), ...fromGroups].filter((id) => UUID.test(id)))];
  if (!none && !picked.length) return { error: "Tick the rooms or a group it uses, or choose “Nothing to clean”." };
  const mine = picked.length ? (await db.select({ id: locations.id }).from(locations).where(eq(locations.orgId, org.id))).map((l) => l.id) : [];
  const roomIds = picked.filter((id) => mine.includes(id));
  await db.update(calendarEvents).set({ roomIds, unsure: [], fixed: true }).where(eq(calendarEvents.id, e.id));
  let also = 0;
  if (fd.get("remember") === "on" && roomIds.length) {
    const key = plain(e.location) || plain(e.title);
    if (key) {
      await changeCleaning(org.id, (s) => ({ ...s, learned: { ...Object.fromEntries(Object.entries(s.learned ?? {}).slice(-199)), [key]: roomIds } }));
      // the same wording on other events that still need checking
      const rest = (await db.select().from(calendarEvents).where(and(eq(calendarEvents.orgId, org.id), eq(calendarEvents.fixed, false)))).filter(
        (o) => o.id !== e.id && !o.roomIds.length && (plain(o.location) || plain(o.title)) === key,
      );
      for (const o of rest) await db.update(calendarEvents).set({ roomIds, unsure: [] }).where(eq(calendarEvents.id, o.id));
      also = rest.length;
    }
  }
  revalidatePath("/", "layout");
  return { ok: none ? "Marked as nothing to clean" : `Rooms saved${also ? `, and on ${also} more event${also === 1 ? "" : "s"} worded the same way` : ""}` };
}

export async function sendCleaningDay(day: string, _prev: ActionState): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireAdmin();
  if (!isValidDate(day)) return { error: "Choose a day." };
  if (await rateLimited(`cleaning-send:${org.id}`, 10, 60 * 60 * 1000)) return { error: "That's a lot of sends this hour. Try again later." };
  const db = await getDb();
  const [fresh] = await db.select().from(organizations).where(eq(organizations.id, org.id));
  const r = await sendDay(fresh, day, await baseUrl());
  revalidatePath("/cleaning");
  const how = [r.texted ? "a text" : null, r.emailed ? "an email" : null].filter(Boolean).join(" and ");
  if (!how) return { error: r.problems.join(" ") };
  return r.problems.length ? { error: `Sent ${how} for ${dayLabel(day)}. ${r.problems.join(" ")}` } : { ok: `Sent ${how} for ${dayLabel(day)} (${r.rooms} room${r.rooms === 1 ? "" : "s"}).` };
}

export async function sendCleaningWeek(_prev: ActionState): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireAdmin();
  if (await rateLimited(`cleaning-send:${org.id}`, 10, 60 * 60 * 1000)) return { error: "That's a lot of sends this hour. Try again later." };
  const db = await getDb();
  const [fresh] = await db.select().from(organizations).where(eq(organizations.id, org.id));
  const r = await sendWeek(fresh, await baseUrl());
  return r.emailed ? { ok: "Week-ahead email sent." } : { error: r.problem ?? "It didn't send." };
}

/** Other names the calendar uses for a room. */
export async function saveAliases(locationId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireTab("locations");
  if (!UUID.test(locationId)) return { error: "That room no longer exists." };
  const db = await getDb();
  const aliases = parseAliases(str(fd, "aliases", 800));
  const done = await db.update(locations).set({ aliases }).where(and(eq(locations.id, locationId), eq(locations.orgId, org.id))).returning({ id: locations.id });
  if (!done.length) return { error: "That room no longer exists." };
  revalidatePath("/", "layout");
  return { ok: aliases.length ? "Saved. They are used the next time the calendar is read." : "Saved" };
}

/** What a room needs each time it's cleaned, ticked from the organisation's one list; a new option joins that list for every room. */
export async function saveCleanTasks(locationId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("locations");
  if (!UUID.test(locationId)) return { error: "That room no longer exists." };
  const db = await getDb();
  let options = cleanOptions(org.cleaning);
  const same = (a: string, b: string) => plain(a) === plain(b);
  // new options, separated by commas
  const fresh: string[] = [];
  for (const part of str(fd, "more", 300).split(/[,\n]+/)) {
    const name = part.replace(/\s+/g, " ").trim().slice(0, 40);
    if (plain(name).length < 2) continue;
    const have = [...options, ...fresh].find((o) => same(o, name));
    fresh.push(have ?? name.charAt(0).toUpperCase() + name.slice(1));
  }
  const added = fresh.filter((f) => !options.includes(f));
  if (options.length + added.length > MAX_CLEAN_TASKS) return { error: `Up to ${MAX_CLEAN_TASKS} options. Remove one first.` };
  if (added.length) {
    options = [...options, ...added];
    await changeCleaning(org.id, (s) => ({ ...s, tasks: options }));
  }
  const ticked = new Set([...fd.getAll("task").map(String), ...fresh]);
  const cleanTasks = options.filter((o) => ticked.has(o));
  const done = await db.update(locations).set({ cleanTasks }).where(and(eq(locations.id, locationId), eq(locations.orgId, org.id))).returning({ id: locations.id });
  if (!done.length) return { error: "That room no longer exists." };
  revalidatePath("/", "layout");
  return { ok: added.length ? `Saved. ${added.join(", ")} can now be ticked on every room.` : "Saved" };
}

/** Renames an option on the list; every room that has it ticked keeps it under the new name. */
export async function renameCleanOption(old: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const options = cleanOptions(org.cleaning);
  if (!options.includes(old)) return { error: "That option is no longer on the list." };
  const name = str(fd, "name", 40).replace(/\s+/g, " ").trim();
  if (plain(name).length < 2) return { error: "Give it a name." };
  if (name === old) return { ok: "Saved" };
  if (options.some((o) => o !== old && plain(o) === plain(name))) return { error: "That is already on the list." };
  await changeCleaning(org.id, (s) => ({ ...s, tasks: options.map((o) => (o === old ? name : o)) }));
  const db = await getDb();
  const rooms = await db.select({ id: locations.id, cleanTasks: locations.cleanTasks }).from(locations).where(eq(locations.orgId, org.id));
  for (const r of rooms.filter((r) => r.cleanTasks.includes(old))) {
    await db.update(locations).set({ cleanTasks: r.cleanTasks.map((t) => (t === old ? name : t)) }).where(eq(locations.id, r.id));
  }
  revalidatePath("/", "layout");
  return { ok: "Saved" };
}

/** Takes an option off the list for every room. */
export async function removeCleanOption(name: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireAdmin();
  const options = cleanOptions(org.cleaning);
  if (!options.includes(name)) return {};
  await changeCleaning(org.id, (s) => ({ ...s, tasks: options.filter((o) => o !== name) }));
  revalidatePath("/", "layout");
  return { ok: `${name} was taken off the list.` };
}

/** The cleaning vendor ticks a room off (or un-ticks it) from their link. */
export async function toggleCleaned(token: string, roomId: string, _prev: ActionState): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  if (await rateLimited("cleaning-tick", 600, 60 * 60 * 1000)) return { error: "Too many attempts. Try again later." };
  const found = await loadDay(token);
  if (!found || !UUID.test(roomId)) return { error: "This link is no longer active." };
  const db = await getDb();
  const done = found.row.done.includes(roomId) ? found.row.done.filter((id) => id !== roomId) : [...found.row.done, roomId].slice(-300);
  await db.update(cleaningDays).set({ done }).where(eq(cleaningDays.id, found.row.id));
  revalidatePath(`/c/${token}`);
  revalidatePath("/cleaning");
  return {};
}

/** Adds or changes a named set of rooms. */
export async function saveGroup(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireTab("locations");
  const name = str(fd, "name", 60);
  if (plain(name).length < 2) return { error: "Give the group a name, like “Kids wing”." };
  const db = await getDb();
  const mine = (await db.select({ id: locations.id }).from(locations).where(eq(locations.orgId, org.id))).map((l) => l.id);
  const roomIds = [...new Set(fd.getAll("room").map(String))].filter((r) => mine.includes(r)).slice(0, 200);
  if (!roomIds.length) return { error: "Tick at least one room for the group." };
  const others = (await db.select().from(roomGroups).where(eq(roomGroups.orgId, org.id))).filter((g) => g.id !== id);
  if (others.some((g) => plain(g.name) === plain(name))) return { error: "There is already a group with that name." };
  if (!id && others.length >= 60) return { error: "That's a lot of groups. Remove one you no longer use first." };
  const values = { name, aliases: parseAliases(str(fd, "aliases", 800)), roomIds };
  if (id) {
    if (!UUID.test(id)) return { error: "That group no longer exists." };
    const done = await db.update(roomGroups).set(values).where(and(eq(roomGroups.id, id), eq(roomGroups.orgId, org.id))).returning({ id: roomGroups.id });
    if (!done.length) return { error: "That group no longer exists." };
  } else await db.insert(roomGroups).values({ ...values, orgId: org.id });
  revalidatePath("/", "layout");
  return { ok: id ? "Saved" : `${name} added` };
}

export async function removeGroup(id: string, _prev: ActionState): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireTab("locations");
  if (!UUID.test(id)) return { error: "That group no longer exists." };
  const db = await getDb();
  await db.delete(roomGroups).where(and(eq(roomGroups.id, id), eq(roomGroups.orgId, org.id)));
  revalidatePath("/", "layout");
  return { ok: "Group removed" };
}

const editable = (day: string, tz: string) => isValidDate(day) && day >= todayIn(tz) && day <= addDays(todayIn(tz), DAYS_AHEAD);

/** An admin adds a room to a day's cleaning that the calendar didn't suggest. */
export async function addCleanRoom(day: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireAdmin();
  if (!editable(day, org.timezone)) return { error: "That day can't be changed." };
  const roomId = str(fd, "room");
  const db = await getDb();
  const [room] = UUID.test(roomId) ? await db.select({ id: locations.id, name: locations.name }).from(locations).where(and(eq(locations.id, roomId), eq(locations.orgId, org.id))) : [];
  if (!room) return { error: "Choose a room to add." };
  const row = await ensureDay(org.id, day);
  if (row.added.length >= 100) return { error: "That's a lot of added rooms for one day." };
  await db.update(cleaningDays).set({ removed: row.removed.filter((id) => id !== room.id), added: [...new Set([...row.added, room.id])] }).where(eq(cleaningDays.id, row.id));
  revalidatePath("/cleaning", "layout");
  revalidatePath(`/c/${row.token}`);
  return { ok: `${room.name} added` };
}

/** Takes a room off a day's cleaning, or puts a removed one back. */
export async function setCleanRoom(day: string, roomId: string, keep: boolean, _prev: ActionState): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireAdmin();
  if (!editable(day, org.timezone) || !UUID.test(roomId)) return { error: "That day can't be changed." };
  const db = await getDb();
  const row = await ensureDay(org.id, day);
  const removed = keep || row.added.includes(roomId) ? row.removed.filter((id) => id !== roomId) : [...new Set([...row.removed, roomId])].slice(-300);
  const added = keep ? row.added : row.added.filter((id) => id !== roomId);
  await db.update(cleaningDays).set({ removed, added }).where(eq(cleaningDays.id, row.id));
  revalidatePath("/cleaning", "layout");
  revalidatePath(`/c/${row.token}`);
  return {};
}

/** Approves one day, or seven days from `from`. Approving a whole week also emails the week ahead to the vendor when that is switched on. */
export async function approveCleaning(from: string, count: number, _prev: ActionState): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireAdmin();
  const n = count === 1 ? 1 : 7;
  const days = Array.from({ length: n }, (_, i) => addDays(from, i)).filter((d) => editable(d, org.timezone));
  if (!isValidDate(from) || !days.length) return { error: "Those days can't be approved." };
  await approveDays(org.id, days);
  revalidatePath("/messages/scheduled");
  revalidatePath("/cleaning", "layout");
  if (n === 1) return { ok: `${dayLabel(days[0])} approved` };
  const db = await getDb();
  const [fresh] = await db.select().from(organizations).where(eq(organizations.id, org.id));
  const s = fresh.cleaning ?? {};
  // the week-ahead email keeps to its set time; it only goes now when that time has passed and it was held for approval
  if (!s.weekly || !s.vendorId || s.weekRemindedFor !== from || s.weekSentFor === from) return { ok: "Approved." };
  const r = await sendWeek(fresh, await baseUrl(), from, true);
  if (!r.emailed) return r.problem
    ? { error: `Approved, but the week-ahead email didn't go. ${r.problem}` }
    : { ok: "Approved. The week-ahead email was already requested." };
  await changeCleaning(org.id, (c) => ({ ...c, weekSentFor: from }));
  return { ok: "Approved, and the week ahead was emailed to the vendor." };
}


/** A click on a room on the map: adds it to the day if it isn't on the list, takes it off if it is. */
export async function toggleCleanRoomOnMap(day: string, roomId: string): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireAdmin();
  if (!editable(day, org.timezone) || !UUID.test(roomId)) return { error: "That day can't be changed." };
  const db = await getDb();
  const [room] = await db.select({ id: locations.id }).from(locations).where(and(eq(locations.id, roomId), eq(locations.orgId, org.id)));
  if (!room) return { error: "That room no longer exists." };
  const on = (await dayPlan(org, day)).rooms.some((r) => r.id === roomId);
  const row = await ensureDay(org.id, day);
  if (on) await db.update(cleaningDays).set({ added: row.added.filter((id) => id !== roomId), removed: row.added.includes(roomId) ? row.removed : [...new Set([...row.removed, roomId])].slice(-300) }).where(eq(cleaningDays.id, row.id));
  else await db.update(cleaningDays).set({ removed: row.removed.filter((id) => id !== roomId), added: row.removed.includes(roomId) ? row.added : [...new Set([...row.added, roomId])].slice(0, 100) }).where(eq(cleaningDays.id, row.id));
  revalidatePath("/cleaning", "layout");
  revalidatePath(`/c/${row.token}`);
  return {};
}
