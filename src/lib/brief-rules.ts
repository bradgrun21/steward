// The morning brief: one short message each morning saying what is on today,
// what is waiting on you and what has gone quiet. Everything in it comes from
// plain lookups, so it never invents or leaves out a job. This file is the
// part with no database in it.

export type BriefSettings = { on?: boolean; hour?: number; weekdays?: boolean; phones?: string[]; emails?: string[] };

export type BriefItem = { text: string; href: string };
export type BriefSection = { key: "today" | "waiting" | "stuck" | "recurring" | "ahead"; title: string; short: string; items: BriefItem[] };

export const BRIEF_HOURS = [5, 6, 7, 8, 9, 10] as const;
export const MAX_PEOPLE = 6;

export function hourLabel(h: number): string {
  return `${h > 12 ? h - 12 : h}:00 ${h >= 12 ? "pm" : "am"}`;
}

/** US mobile numbers, one per line or separated by commas, as 10 digits. Anything else is reported back. */
export function parsePhones(text: string): { phones: string[]; bad: string[] } {
  const phones: string[] = [];
  const bad: string[] = [];
  for (const part of text.split(/[\n,;]+/).map((p) => p.trim()).filter(Boolean)) {
    let d = part.replace(/\D/g, "");
    if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
    if (d.length === 10) {
      if (!phones.includes(d)) phones.push(d);
    } else bad.push(part);
  }
  return { phones, bad };
}

export function parseEmails(text: string): { emails: string[]; bad: string[] } {
  const emails: string[] = [];
  const bad: string[] = [];
  for (const part of text.split(/[\s,;]+/).map((p) => p.trim().toLowerCase()).filter(Boolean)) {
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(part) && part.length <= 200) {
      if (!emails.includes(part)) emails.push(part);
    } else bad.push(part);
  }
  return { emails, bad };
}

export function showPhone(d: string): string {
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** The date, hour and day of the week it is right now where the organisation is. */
export function localNow(timezone: string, now = new Date()): { date: string; hour: number; weekend: boolean; monday: boolean } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekend: parts.weekday === "Sat" || parts.weekday === "Sun", monday: parts.weekday === "Mon" };
}

/** Whether today's brief should go out now: switched on, someone to send to, past the chosen hour, not sent yet today. */
export function briefDue(s: BriefSettings, sentOn: string | null, now: { date: string; hour: number; weekend: boolean }): boolean {
  if (!s.on) return false;
  if (!(s.phones?.length || s.emails?.length)) return false;
  if (s.weekdays && now.weekend) return false;
  if (sentOn === now.date) return false;
  // not late at night either: a server that was down all day shouldn't text at 11pm
  return now.hour >= (s.hour ?? 7) && now.hour < 20;
}

const total = (sections: BriefSection[]) => sections.reduce((n, s) => n + s.items.length, 0);

/** The text message: counts only, then the link. Kept short so it stays one or two segments. */
export function briefSms(name: string, sections: BriefSection[], link: string | null, footer: string): string {
  return `${name}: Morning brief. ${briefSummary(sections)}${link ? ` ${link}` : ""} ${footer}`;
}

export function briefSummary(sections: BriefSection[]): string {
  const counts = sections.filter((s) => s.items.length).map((s) => `${s.items.length} ${s.short}`);
  const body = counts.length ? counts.join(", ") : "nothing needs you today";
  return `${body[0].toUpperCase()}${body.slice(1)}.`;
}

/** The email: every item written out, with its own link. */
export function briefEmail(orgName: string, dateLabel: string, sections: BriefSection[], base: string): { subject: string; text: string } {
  const n = total(sections);
  const lines: string[] = [`Morning brief for ${orgName}, ${dateLabel}`, ""];
  if (!n) lines.push("Nothing needs you today.");
  for (const s of sections.filter((s) => s.items.length)) {
    lines.push(`${s.title.toUpperCase()} (${s.items.length})`);
    for (const i of s.items.slice(0, 15)) lines.push(`- ${i.text}${base ? `\n  ${base}${i.href}` : ""}`);
    if (s.items.length > 15) lines.push(`- and ${s.items.length - 15} more`);
    lines.push("");
  }
  if (base) lines.push(`The full list: ${base}/brief`);
  return { subject: `Morning brief: ${n ? `${n} thing${n === 1 ? "" : "s"} today` : "all clear"} (${orgName})`, text: lines.join("\n").trim() };
}
