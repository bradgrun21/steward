import { eventsEnabled } from "./events-switch";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { briefSummary, hourLabel, localNow, showPhone } from "./brief-rules";
import { dayLabel, nextMonday, rangeCounts, reviewOn, reviewRecipients, timing } from "./cleaning";
import { ACTIVE_STATUSES } from "./constants";
import { addDays } from "./dates";
import { zonedToUtc } from "./ics";
import { emailConfigured } from "./notify";
import { REMINDER_HOUR, reminderSlot, visitDate } from "./reminders";
import { smsConfigured } from "./sms";
import { briefText, cleaningText, reminderText, type ScheduledSms } from "./scheduled-sms";
import { readScheduledEdits } from "./scheduled-edits";
import { briefSlot, buildBrief } from "./brief";
import { emailKey, emailSlot, textKey, type EmailSlot } from "./scheduled-outbox";
import { deliveryStates, readEmailEdits } from "./scheduled-store";

const { workOrders, vendors } = schema;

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
  sms?: ScheduledSms & { custom: string | null; to: string[]; previewBody?: string };
  email?: EmailSlot & { edited: boolean };
  deliveryNote?: string;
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

/** Project upcoming sends from the timer settings and load only their individual edits. */
export async function scheduledMessages(org: Organization, showBrief = true): Promise<Scheduled[]> {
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
      sms: { ...reminderText(org, wo, vendor), custom: null, to: vendor.phone ? [vendor.phone] : [] },
      email: { ...reminderSlot(org, wo, vendor), edited: false },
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
      sms: { ...briefText(org, day), custom: null, to: b.phones ?? [] },
      email: { ...briefSlot(org, day), edited: false },
      what: `What's on that day, what is waiting on you and what has gone quiet${b.weekdays ? " (weekdays only)" : ""}`,
      href: "/settings",
    });
  }

  // 3. cleaning: each day's list, the week ahead, and the note asking admins to look it over
  const s = org.cleaning ?? {};
  const [vendor] = eventsEnabled && s.vendorId ? await db.select().from(vendors).where(and(eq(vendors.id, s.vendorId), eq(vendors.orgId, org.id))) : [];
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
          sms: { ...cleaningText(org, day, vendor, c?.rooms ?? 0), custom: null, to: vendor.phone ? [vendor.phone] : [] },
          email: { ...emailSlot(org.id, "day", day, vendor.email ? [vendor.email] : [], vendor.id), edited: false },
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
        email: { ...emailSlot(org.id, "week", monday, vendor.email ? [vendor.email] : [], vendor.id), edited: false },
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
        const admins = await reviewRecipients(org.id);
        add({
          key: "ask",
          ...w,
          kind: "Review notice",
          to: admins.map((a) => a.name).join(", ") || "Admins",
          ...channels(false, true),
          email: { ...emailSlot(org.id, "review", monday, admins.map(a => a.email)), edited: false },
          what: `A note that the cleaning for ${dayLabel(monday)} to ${dayLabel(addDays(monday, 6))} is ready to look over`,
          href: `/cleaning/review?from=${monday}`,
        });
      }
    }
  }
  // Only display remaining recipients. Send now and the timers use these same
  // keys, even when an early send happened on a different calendar date.
  const keys: string[] = [];
  for (const m of out) {
    if (!m.via.includes("Text")) delete m.sms;
    if (!m.via.includes("Email")) delete m.email;
    if (m.email) for (const to of m.email.to) keys.push(emailKey(m.email, to));
    if (m.sms) for (const to of m.sms.to) keys.push(textKey(m.day, m.sms.id, to, m.kind === "Morning brief"));
  }
  const [states, texts, emails] = await Promise.all([
    deliveryStates(org.id, keys),
    readScheduledEdits(org.id, out.flatMap(m => m.sms ? [m.sms.id] : []), db),
    readEmailEdits(org.id, out.flatMap(m => m.email ? [m.email.id] : [])),
  ]);
  for (const m of out) {
    let sent = 0, pending = 0;
    const available = (key: string) => {
      const status = states.get(key);
      if (!status) return true;
      if (status === "sent") sent++;
      else pending++;
      return false;
    };
    const { email, sms } = m;
    if (email) {
      email.to = email.to.filter(to => available(emailKey(email, to)));
      email.edited = emails.has(email.id);
      if (!email.to.length) delete m.email;
    }
    if (sms) {
      sms.to = sms.to.filter(to => available(textKey(m.day, sms.id, to, m.kind === "Morning brief")));
      sms.custom = texts.get(sms.id) ?? null;
      if (!sms.to.length) delete m.sms;
      else if (showBrief && m.kind === "Morning brief") sms.previewBody = briefSummary(await buildBrief(org, m.at));
    }
    m.via = m.via.filter(v => v === "Text" ? !!m.sms : !!m.email);
    if (m.kind === "Morning brief" && m.via.length)
      m.to = [...(m.sms?.to ?? []).map(showPhone), ...(m.email?.to ?? [])].join(", ");
    if (pending) {
      m.deliveryNote = "A delivery is in progress or unconfirmed. Steward won’t repeat it.";
      if (!m.via.length) { m.problem = m.deliveryNote; delete m.deliveryNote; }
    } else if (sent) m.deliveryNote = "Already sent to some recipients. Only remaining deliveries are shown.";
    else if (!m.via.length && !m.problem) m.problem = "No recipients are available.";
  }
  const remaining = out.filter(m => m.via.length || m.problem);
  return remaining.sort((a, b2) => a.at.getTime() - b2.at.getTime() || a.kind.localeCompare(b2.kind));
}

export { hourLabel };
