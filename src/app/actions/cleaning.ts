"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireAdmin, requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { SEND_HOURS, changeCleaning, cleanFeedUrl, dayLabel, loadDay, sealFeed, sendDay, sendWeek, syncCalendar } from "@/lib/cleaning";
import { isValidDate } from "@/lib/dates";
import { int, rateLimited, str, type ActionState } from "@/lib/form";
import { parseAliases, plain } from "@/lib/room-match";

const { organizations, vendors, locations, calendarEvents, cleaningDays, roomGroups } = schema;
const UUID = /^[0-9a-f-]{36}$/;

const readOut = (r: Awaited<ReturnType<typeof syncCalendar>>): ActionState =>
  r.ok
    ? { ok: `Read ${r.events} event${r.events === 1 ? "" : "s"} for the next three weeks: ${r.withRooms} with rooms found${r.toCheck ? `, ${r.toCheck} to check` : ""}.` }
    : { error: r.error };

export async function saveCleaning(_prev: ActionState, fd: FormData): Promise<ActionState> {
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
  const next = await changeCleaning(org.id, (s) => ({ ...s, ...(feed ? { feed, syncedAt: undefined, syncError: null } : {}), vendorId: v?.id ?? null, auto, weekly, hour: SEND_HOURS.find((h) => h === hour) ?? 7 }));
  revalidatePath("/", "layout");
  if (!feed) return { ok: "Saved" };
  const r = await syncCalendar({ id: org.id, timezone: org.timezone, cleaning: next });
  revalidatePath("/", "layout");
  return r.ok ? { ok: `Saved. ${readOut(r)?.ok ?? ""}` } : { error: `Saved, but the calendar couldn't be read. ${r.error}` };
}

export async function disconnectCalendar(_prev: ActionState): Promise<ActionState> {
  const { org } = await requireAdmin();
  const db = await getDb();
  await changeCleaning(org.id, (s) => ({ ...s, feed: undefined, auto: false, weekly: false, syncedAt: undefined, syncError: null }));
  await db.delete(calendarEvents).where(eq(calendarEvents.orgId, org.id));
  revalidatePath("/", "layout");
  return { ok: "Calendar disconnected" };
}

export async function readCalendarNow(_prev: ActionState): Promise<ActionState> {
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
  const { org } = await requireAdmin();
  if (await rateLimited(`cleaning-send:${org.id}`, 10, 60 * 60 * 1000)) return { error: "That's a lot of sends this hour. Try again later." };
  const db = await getDb();
  const [fresh] = await db.select().from(organizations).where(eq(organizations.id, org.id));
  const r = await sendWeek(fresh, await baseUrl());
  return r.emailed ? { ok: "Week-ahead email sent." } : { error: r.problem ?? "It didn't send." };
}

/** Other names the calendar uses for a room. */
export async function saveAliases(locationId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("locations");
  if (!UUID.test(locationId)) return { error: "That room no longer exists." };
  const db = await getDb();
  const aliases = parseAliases(str(fd, "aliases", 800));
  const done = await db.update(locations).set({ aliases }).where(and(eq(locations.id, locationId), eq(locations.orgId, org.id))).returning({ id: locations.id });
  if (!done.length) return { error: "That room no longer exists." };
  revalidatePath("/", "layout");
  return { ok: aliases.length ? "Saved. They are used the next time the calendar is read." : "Saved" };
}

/** The cleaning vendor ticks a room off (or un-ticks it) from their link. */
export async function toggleCleaned(token: string, roomId: string, _prev: ActionState): Promise<ActionState> {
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
  const { org } = await requireTab("locations");
  if (!UUID.test(id)) return { error: "That group no longer exists." };
  const db = await getDb();
  await db.delete(roomGroups).where(and(eq(roomGroups.id, id), eq(roomGroups.orgId, org.id)));
  revalidatePath("/", "layout");
  return { ok: "Group removed" };
}
