// Reads a calendar feed (the .ics text a "subscribe" link returns) and lists
// what happens on each day, repeating events included. No database in here.

export type IcsTime = { date: string; time: string | null; tz: string | null };
export type IcsEvent = {
  uid: string;
  title: string;
  location: string;
  description: string;
  start: IcsTime;
  end: IcsTime | null;
  rrule: Record<string, string> | null;
  exdates: IcsTime[];
  recurrenceId: IcsTime | null;
  cancelled: boolean;
};
export type Occurrence = { key: string; uid: string; title: string; location: string; description: string; start: Date; end: Date; allDay: boolean };

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const dayNum = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
const plusDays = (date: string, n: number) => ymd(new Date(dayNum(date) + n * 86400000));

function unescape(v: string): string {
  return v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

function time(value: string, params: Record<string, string>): IcsTime | null {
  const m = value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4]) return { date, time: null, tz: null };
  return { date, time: `${m[4]}:${m[5]}`, tz: m[7] ? "UTC" : (params.TZID ?? null) };
}

/** Every event in the feed, as written. Bad lines are skipped rather than failing the whole feed. */
export function parseIcs(text: string): IcsEvent[] {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const out: IcsEvent[] = [];
  let cur: IcsEvent | null = null;
  let depth = 0; // alarms and other blocks nested inside an event are ignored
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      cur = { uid: "", title: "", location: "", description: "", start: { date: "", time: null, tz: null }, end: null, rrule: null, exdates: [], recurrenceId: null, cancelled: false };
      depth = 0;
      continue;
    }
    if (!cur) continue;
    if (line === "END:VEVENT") {
      if (cur.start.date) out.push({ ...cur, uid: cur.uid || `${cur.title}|${cur.start.date}` });
      cur = null;
      continue;
    }
    if (line.startsWith("BEGIN:")) depth++;
    else if (line.startsWith("END:")) depth--;
    if (depth > 0 || line.startsWith("END:")) continue;
    const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    if (colon < 0) continue;
    const [name, ...ps] = line.slice(0, colon).split(";");
    const value = line.slice(colon + 1);
    const params = Object.fromEntries(ps.map((p) => [p.split("=")[0].toUpperCase(), (p.split("=")[1] ?? "").replace(/^"|"$/g, "")]));
    switch (name.toUpperCase()) {
      case "UID": cur.uid = value.trim(); break;
      case "SUMMARY": cur.title = unescape(value).trim().slice(0, 300); break;
      case "LOCATION": cur.location = unescape(value).trim().slice(0, 500); break;
      case "DESCRIPTION": cur.description = unescape(value).trim().slice(0, 4000); break;
      case "STATUS": cur.cancelled = value.trim().toUpperCase() === "CANCELLED"; break;
      case "DTSTART": cur.start = time(value, params) ?? cur.start; break;
      case "DTEND": cur.end = time(value, params); break;
      case "RECURRENCE-ID": cur.recurrenceId = time(value, params); break;
      case "EXDATE":
        for (const v of value.split(",")) {
          const t = time(v, params);
          if (t) cur.exdates.push(t);
        }
        break;
      case "RRULE":
        cur.rrule = Object.fromEntries(value.split(";").map((p) => [p.split("=")[0].toUpperCase(), p.split("=")[1] ?? ""]));
        break;
    }
  }
  return out;
}

function validZone(tz: string | null, fallback: string): string {
  if (!tz) return fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return fallback; // Outlook's own zone names ("Central Standard Time") aren't understood: use the organisation's
  }
}

/** The moment a clock time on a date happens in a time zone. */
export function zonedToUtc(date: string, hhmm: string, tz: string): Date {
  const want = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), +hhmm.slice(0, 2), +hhmm.slice(3, 5));
  const shown = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(new Date(t))
        .map((x) => [x.type, x.value]),
    );
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  };
  let guess = want;
  for (let i = 0; i < 3; i++) guess += want - shown(guess);
  return new Date(guess);
}

/** The date and clock time a moment falls on in a time zone. */
export function localParts(d: Date, tz: string): { date: string; time: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const moment = (t: IcsTime, zone: string) => zonedToUtc(t.date, t.time ?? "00:00", t.tz === "UTC" ? "UTC" : validZone(t.tz, zone));

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const weekday = (date: string) => new Date(dayNum(date)).getUTCDay();
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The dates a repeating event starts on, from its first date up to `last`. */
export function repeatDates(first: string, rule: Record<string, string>, last: string, untilLocal: string | null): string[] {
  const freq = rule.FREQ;
  const every = Math.max(1, parseInt(rule.INTERVAL || "1", 10) || 1);
  const count = rule.COUNT ? parseInt(rule.COUNT, 10) : Infinity;
  const stop = untilLocal && untilLocal < last ? untilLocal : last;
  const byDay = (rule.BYDAY || "").split(",").filter(Boolean).map((d) => ({ n: parseInt(d, 10) || 0, wd: WEEKDAYS.indexOf(d.slice(-2)) })).filter((d) => d.wd >= 0);
  const byMonthDay = (rule.BYMONTHDAY || "").split(",").map((n) => parseInt(n, 10)).filter((n) => n);
  const out: string[] = [];
  const add = (d: string) => {
    if (d >= first && d <= stop && out.length < count && !out.includes(d)) out.push(d);
  };
  const y0 = +first.slice(0, 4);
  const m0 = +first.slice(5, 7) - 1;
  const d0 = +first.slice(8, 10);
  if (freq === "DAILY") {
    for (let d = first, i = 0; d <= stop && out.length < count && i < 4000; d = plusDays(d, every), i++) {
      if (!byDay.length || byDay.some((b) => b.wd === weekday(d))) add(d);
    }
  } else if (freq === "WEEKLY") {
    const days = byDay.length ? byDay.map((b) => b.wd).sort((a, b) => a - b) : [weekday(first)];
    const wkst = Math.max(0, WEEKDAYS.indexOf(rule.WKST || "MO"));
    const weekStart = plusDays(first, -((weekday(first) - wkst + 7) % 7));
    for (let w = weekStart, i = 0; w <= stop && out.length < count && i < 2000; w = plusDays(w, 7 * every), i++) {
      for (let k = 0; k < 7; k++) {
        const d = plusDays(w, k);
        if (days.includes(weekday(d))) add(d);
      }
    }
  } else if (freq === "MONTHLY" || freq === "YEARLY") {
    const step = freq === "YEARLY" ? 12 * every : every;
    for (let i = 0; i < 1200 && out.length < count; i++) {
      const total = m0 + i * step;
      const y = y0 + Math.floor(total / 12);
      const m = total % 12;
      const len = daysIn(y, m);
      const mk = (day: number) => `${y}-${pad(m + 1)}-${pad(day)}`;
      if (mk(1) > stop) break;
      const picks: string[] = [];
      if (byDay.length) {
        for (const b of byDay) {
          const hits: number[] = [];
          for (let day = 1; day <= len; day++) if (weekday(mk(day)) === b.wd) hits.push(day);
          if (b.n > 0 && hits[b.n - 1]) picks.push(mk(hits[b.n - 1]));
          else if (b.n < 0 && hits[hits.length + b.n]) picks.push(mk(hits[hits.length + b.n]));
          else if (b.n === 0) picks.push(...hits.map(mk));
        }
      } else if (byMonthDay.length) {
        for (const n of byMonthDay) {
          const day = n > 0 ? n : len + 1 + n;
          if (day >= 1 && day <= len) picks.push(mk(day));
        }
      } else if (d0 <= len) picks.push(mk(d0));
      picks.sort().forEach(add);
    }
  } else add(first);
  return out;
}

/** Every time an event happens between two dates (inclusive), newest edits to a single date applied. */
export function occurrences(events: IcsEvent[], from: string, to: string, zone: string): Occurrence[] {
  const out: Occurrence[] = [];
  // one changed or cancelled date of a repeating event arrives as its own entry
  const changed = new Set(events.filter((e) => e.recurrenceId).map((e) => `${e.uid}|${moment(e.recurrenceId!, zone).getTime()}`));
  const lo = zonedToUtc(from, "00:00", zone).getTime();
  const hi = zonedToUtc(plusDays(to, 1), "00:00", zone).getTime();
  for (const e of events) {
    if (e.cancelled) continue;
    const allDay = e.start.time === null;
    const startMs = moment(e.start, zone).getTime();
    const endMs = e.end ? moment(e.end, zone).getTime() : startMs + (allDay ? 86400000 : 3600000);
    // All-day spans end at local midnight, even across daylight saving changes.
    const span = allDay && !e.end?.time
      ? Math.max(1, e.end ? (dayNum(e.end.date) - dayNum(e.start.date)) / 86400000 : 1)
      : null;
    const length = Math.max(endMs - startMs, 0);
    const dates = e.rrule && !e.recurrenceId
      ? repeatDates(
          e.start.date,
          e.rrule,
          plusDays(to, 1),
          e.rrule.UNTIL ? (time(e.rrule.UNTIL, {})?.time ? localParts(moment(time(e.rrule.UNTIL, {})!, zone), validZone(e.start.tz === "UTC" ? "UTC" : e.start.tz, zone)).date : (time(e.rrule.UNTIL, {})?.date ?? null)) : null,
        )
      : [e.start.date];
    const skip = new Set(e.exdates.map((x) => moment(x, zone).getTime()));
    for (const date of dates) {
      const start = moment({ ...e.start, date }, zone);
      const s = start.getTime();
      if (s >= hi) continue;
      const end = span === null ? new Date(s + length) : moment({ ...e.start, date: plusDays(date, span) }, zone);
      if (+end <= lo) continue;
      if (skip.has(s)) continue;
      if (!e.recurrenceId && e.rrule && changed.has(`${e.uid}|${s}`)) continue;
      out.push({ key: `${e.uid}|${start.toISOString()}`.slice(0, 400), uid: e.uid, title: e.title || "Untitled event", location: e.location, description: e.description, start, end, allDay });
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title));
}
