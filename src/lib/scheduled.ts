import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { hourLabel, localNow, showPhone } from "./brief-rules";
import { dayLabel, nextMonday, rangeCounts, reviewOn, timing } from "./cleaning";
import { ACTIVE_STATUSES } from "./constants";
import { addDays } from "./dates";
import { zonedToUtc } from "./ics";
import { emailConfigured } from "./notify";
import { REMINDER_HOUR, visitDate } from "./reminders";
import { smsConfigured } from "./sms";
import { briefText, cleaningText, reminderText, type ScheduledSms } from "./scheduled-sms";
import { readScheduledEdits } from "./scheduled-edits";

const { workOrders, vendors, users } = schema;

export type Scheduled = {
  key: string;
  /** the local day and hour it is set to go */
  day: string;
  hour: number;
  at: Date;
  kind: "Vendor reminder" | "Morning brief" | "Cleaning list" | "Week ahead" | "Review notice";
  to: string;
  via: string[];
  what: string;
  sms?: ScheduledSms & { custom: string | null };
  href: string;
  /** why it will wait or can't go, if it would */
  hold?: string;
  problem?: string;
};

const pad = (h: number) => `${String(h).padStart(2, "0")}:00`;
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

function emailIssue() {
  return process.env.RESEND_API_KEY
    ? "Email is off. Set EMAIL_FROM in Render to a sender on a verified Resend domain."
    : "Email is off. Connect Resend in Render and set a verified sender.";
}

function channels(text: boolean, email: boolean) {
  const via: string[] = [];
  if (text && smsConfigured()) via.push("Text");
  if (email && emailConfigured()) via.push("Email");
  const problem = via.length ? undefined : email ? emailIssue() : "Texting isn't set up on this server.";
  return { via, problem };
}

function reach(v: { name: string; phone: string | null; email: string | null; smsConsentAt: Date | null }, textToo = true) {
  const text = !!(textToo && v.phone && v.smsConsentAt);
  if (text || v.email) return channels(text, !!v.email);
  return { via: [], problem: textToo
    ? `${v.name} needs an email address or a phone number with permission to text.`
    : `${v.name} has no email address saved.` };
}

/** Project upcoming sends from the timer settings and load only their individual text edits. */
export async function scheduledMessages(org: Organization): Promise<Scheduled[]> {
  const db = await getDb();
  const tz = org.timezone;
  const now = localNow(tz);
  const today = now.date;
  const out: Scheduled[] = [];
  const add = (m: Omit<Scheduled, "at">) => out.push({ ...m, at: zonedToUtc(m.day, pad(m.hour), tz) });

  // 1. reminders to vendors before a visit
  const jobs = await db
    .select({ wo: workOrders, vendor: vendors })
    .from(workOrders)
    .innerJoin(vendors, and(eq(vendors.id, workOrders.vendorId), eq(vendors.orgId, workOrders.orgId)))
    .where(and(eq(workOrders.orgId, org.id), inArray(workOrders.status, ACTIVE_STATUSES), inArray(workOrders.vendorStatus, ["sent", "accepted"]), isNotNull(workOrders.reminderDays), isNull(workOrders.reminderSentAt)))
    .limit(200);
  for (const { wo, vendor } of jobs) {
    const visit = visitDate(wo);
    if (!visit || visit < addDays(today, -1)) continue;
    const due = addDays(visit, -wo.reminderDays!);
    // one that is already due goes at the next hourly check
    const day = due < today ? today : due;
    const hour = day === today ? Math.max(REMINDER_HOUR, now.hour) : REMINDER_HOUR;
    add({
      key: `r-${wo.id}`,
      day,
      hour,
      kind: "Vendor reminder",
      to: vendor.name,
      ...reach(vendor),
      what: `Reminder for work order #${wo.number}: ${wo.title}`,
      sms: { ...reminderText(org, wo, vendor), custom: null },
      href: `/work-orders/${wo.id}`,
    });
  }

  // 2. the morning brief
  const b = org.brief ?? {};
  if (b.on && (b.phones?.length || b.emails?.length)) {
    const hour = b.hour ?? 7;
    let day = today;
    for (let i = 0; i < 8; i++) {
      const wd = weekdayOf(day);
      const weekend = wd === 0 || wd === 6;
      const gone = day === today && (org.briefSentOn === today || now.hour >= 20);
      if (!(b.weekdays && weekend) && !gone) break;
      day = addDays(day, 1);
    }
    add({
      key: "brief",
      day,
      hour: day === today ? Math.max(hour, now.hour) : hour,
      kind: "Morning brief",
      to: [...(b.phones ?? []).map(showPhone), ...(b.emails ?? [])].join(", "),
      ...channels(!!b.phones?.length, !!b.emails?.length),
      sms: { ...briefText(org, day), custom: null },
      what: `What's on that day, what is waiting on you and what has gone quiet${b.weekdays ? " (weekdays only)" : ""}`,
      href: "/settings",
    });
  }

  // 3. cleaning: each day's list, the week ahead, and the note asking admins to look it over
  const s = org.cleaning ?? {};
  const [vendor] = s.vendorId ? await db.select().from(vendors).where(and(eq(vendors.id, s.vendorId), eq(vendors.orgId, org.id))) : [];
  if (s.feed && vendor) {
    const review = reviewOn(s);
    const tm = timing(s);
    const counts = await rangeCounts(org, today, 21);
    const count = (d: string) => counts.find((c) => c.day === d);
    const weekApproved = (monday: string) => Array.from({ length: 7 }, (_, i) => count(addDays(monday, i))).every((c) => c?.approved);
    if (s.auto) {
      const hour = s.hour ?? 7;
      for (let i = 0; i < 7; i++) {
        const day = addDays(today, i);
        if (day === today && (s.daySentOn === today || now.hour >= 22)) continue;
        const c = count(day);
        add({
          key: `c-${day}`,
          day,
          hour: day === today ? Math.max(hour, now.hour) : hour,
          kind: "Cleaning list",
          to: vendor.name,
          ...reach(vendor),
          sms: { ...cleaningText(org, day, vendor, c?.rooms ?? 0), custom: null },
          what: `Cleaning list for ${dayLabel(day)}: ${c?.rooms ? `${c.rooms} room${c.rooms === 1 ? "" : "s"}` : "no rooms to clean"}, with the link to the map`,
          href: `/cleaning?day=${day}`,
          hold: review && !c?.approved ? "Waiting for an admin to approve this day. It goes within ten minutes of approval." : undefined,
        });
      }
    }
    const nextOn = (weekday: number, hour: number, skipToday: boolean) => {
      let day = today;
      for (let i = 0; i < 8; i++) {
        if (weekdayOf(day) === weekday && !(day === today && (skipToday || now.hour >= 22))) break;
        day = addDays(day, 1);
      }
      return { day, hour: day === today ? Math.max(hour, now.hour) : hour };
    };
    if (s.weekly) {
      const sentThis = s.weekSentOn === today || s.weekSentFor === nextMonday(today);
      const w = nextOn(tm.weekDay, tm.weekHour, sentThis);
      const monday = nextMonday(w.day);
      add({
        key: "week",
        ...w,
        kind: "Week ahead",
        to: vendor.name,
        ...reach(vendor, false),
        what: `The week ahead, ${dayLabel(monday)} to ${dayLabel(addDays(monday, 6))}: rooms to clean each day`,
        href: `/cleaning/review?from=${monday}`,
        hold: review && !weekApproved(monday) ? "Held until every day that week is approved." : undefined,
      });
    }
    if (review && (s.auto || s.weekly)) {
      const asked = s.weekAskedFor === nextMonday(today);
      const w = nextOn(tm.askDay, tm.askHour, asked);
      const monday = nextMonday(w.day);
      // nothing to ask when the week is already approved
      if (!weekApproved(monday)) {
        const admins = await db.select({ name: users.name }).from(users).where(and(eq(users.orgId, org.id), eq(users.role, "admin")));
        add({
          key: "ask",
          ...w,
          kind: "Review notice",
          to: admins.map((a) => a.name).join(", ") || "Admins",
          ...channels(false, true),
          what: `A note that the cleaning for ${dayLabel(monday)} to ${dayLabel(addDays(monday, 6))} is ready to look over`,
          href: `/cleaning/review?from=${monday}`,
        });
      }
    }
  }
  const texts = out.flatMap(m => {
    if (!m.via.includes("Text")) delete m.sms;
    return m.sms ? [m.sms] : [];
  });
  const edits = await readScheduledEdits(org.id, texts.map(t => t.id), db);
  for (const t of texts) t.custom = edits.get(t.id) ?? null;
  return out.sort((a, b2) => a.at.getTime() - b2.at.getTime() || a.kind.localeCompare(b2.kind));
}

export { hourLabel };
