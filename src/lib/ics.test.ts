import assert from "node:assert/strict";
import { test } from "node:test";
import { localParts, occurrences, parseIcs, repeatDates, zonedToUtc } from "./ics";

const TZ = "America/Chicago";
const feed = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body.trim().split("\n").join("\r\n")}\r\nEND:VCALENDAR\r\n`;

test("reads a plain event with folded lines and escapes", () => {
  const [e] = parseIcs(feed(`
BEGIN:VEVENT
UID:a1
SUMMARY:Kids Night\\, Fall
LOCATION:North Building - First
  Grade Room
DESCRIPTION:Rooms: Nursery\\nGym
DTSTART;TZID=America/Chicago:20261216T180000
DTEND;TZID=America/Chicago:20261216T200000
BEGIN:VALARM
DESCRIPTION:Reminder
END:VALARM
END:VEVENT`));
  assert.equal(e.title, "Kids Night, Fall");
  assert.equal(e.location, "North Building - First Grade Room");
  assert.equal(e.description, "Rooms: Nursery\nGym");
  const [o] = occurrences([e], "2026-12-16", "2026-12-16", TZ);
  assert.equal(o.start.toISOString(), "2026-12-17T00:00:00.000Z");
  assert.equal(o.end.toISOString(), "2026-12-17T02:00:00.000Z");
});

test("clock times land right across daylight saving", () => {
  assert.equal(zonedToUtc("2026-07-01", "09:00", TZ).toISOString(), "2026-07-01T14:00:00.000Z");
  assert.equal(zonedToUtc("2026-12-01", "09:00", TZ).toISOString(), "2026-12-01T15:00:00.000Z");
  assert.deepEqual(localParts(new Date("2026-12-17T02:30:00Z"), TZ), { date: "2026-12-16", time: "20:30" });
});

test("weekly repeats, with a skipped date and one moved date", () => {
  const events = parseIcs(feed(`
BEGIN:VEVENT
UID:w1
SUMMARY:Sunday service
DTSTART;TZID=America/Chicago:20261101T100000
DTEND;TZID=America/Chicago:20261101T113000
RRULE:FREQ=WEEKLY;BYDAY=SU,WE
EXDATE;TZID=America/Chicago:20261216T100000
END:VEVENT
BEGIN:VEVENT
UID:w1
RECURRENCE-ID;TZID=America/Chicago:20261220T100000
SUMMARY:Sunday service (Christmas)
DTSTART;TZID=America/Chicago:20261220T160000
DTEND;TZID=America/Chicago:20261220T180000
END:VEVENT`));
  const got = occurrences(events, "2026-12-13", "2026-12-23", TZ).map((o) => `${localParts(o.start, TZ).date} ${localParts(o.start, TZ).time} ${o.title}`);
  assert.deepEqual(got, ["2026-12-13 10:00 Sunday service", "2026-12-20 16:00 Sunday service (Christmas)", "2026-12-23 10:00 Sunday service"]);
});

test("monthly on the first Sunday, counted and until", () => {
  assert.deepEqual(repeatDates("2026-10-04", { FREQ: "MONTHLY", BYDAY: "1SU" }, "2027-01-31", null), ["2026-10-04", "2026-11-01", "2026-12-06", "2027-01-03"]);
  assert.deepEqual(repeatDates("2026-12-01", { FREQ: "DAILY", COUNT: "3" }, "2027-01-31", null), ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.deepEqual(repeatDates("2026-12-01", { FREQ: "WEEKLY", INTERVAL: "2" }, "2027-01-31", "2026-12-31"), ["2026-12-01", "2026-12-15", "2026-12-29"]);
  assert.deepEqual(repeatDates("2026-01-31", { FREQ: "MONTHLY" }, "2026-04-30", null), ["2026-01-31", "2026-03-31"]);
});

test("all-day and cancelled events", () => {
  const events = parseIcs(feed(`
BEGIN:VEVENT
UID:d1
SUMMARY:Fall festival
DTSTART;VALUE=DATE:20261217
DTEND;VALUE=DATE:20261219
END:VEVENT
BEGIN:VEVENT
UID:c1
SUMMARY:Called off
STATUS:CANCELLED
DTSTART:20261217T180000Z
END:VEVENT`));
  const got = occurrences(events, "2026-12-18", "2026-12-18", TZ);
  assert.equal(got.length, 1);
  assert.equal(got[0].allDay, true);
  assert.equal(localParts(got[0].end, TZ).date, "2026-12-19");
});
