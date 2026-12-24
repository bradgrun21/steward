import assert from "node:assert/strict";
import { test } from "node:test";
import { directoryDays } from "./event-days";
import { occurrences, parseIcs, localParts } from "./ics";

test("Week of Prayer is one plan covering each occupied day, including across months", () => {
  const tz = "America/Chicago";
  const events = occurrences(parseIcs(`BEGIN:VCALENDAR
BEGIN:VEVENT
UID:prayer
SUMMARY:Week of Prayer
DTSTART;VALUE=DATE:20270129
DTEND;VALUE=DATE:20270205
END:VEVENT
END:VCALENDAR`), "2027-02-01", "2027-02-07", tz);
  assert.equal(events.length, 1);
  const [e] = events;
  const span = { allDay: e.allDay, day: localParts(e.start, tz).date, end: localParts(new Date(+e.end - 1), tz).date };
  const days = ["2027-01-29","2027-01-30","2027-01-31","2027-02-01","2027-02-02","2027-02-03","2027-02-04"];
  assert.deepEqual(directoryDays(span, days[0], "Upcoming", ""), days);
  assert.deepEqual(directoryDays(span, days[3], "Upcoming", ""), days.slice(3));
  assert.deepEqual(directoryDays(span, days[3], "Past", ""), days.slice(0, 3));
  assert.deepEqual(directoryDays(span, "2027-01-27", "7 days", ""), days.slice(0, 5));
  assert.deepEqual(directoryDays(span, days[0], "By date", days[4]), [days[4]]);
  assert.deepEqual(directoryDays(span, days[0], "By date", "2027-02-05"), []);
  assert.deepEqual(directoryDays(span, days[3], "Hidden", ""), [days[0]]);
  assert.deepEqual(directoryDays({...span, allDay:false}, days[0], "Upcoming", ""), [days[0]]);
});

test("a recurring all-day event ends at midnight after the spring clock change", () => {
  const tz = "America/Chicago";
  const events = occurrences(parseIcs(`BEGIN:VCALENDAR
BEGIN:VEVENT
UID:sunday
DTSTART;VALUE=DATE:20270307
RRULE:FREQ=WEEKLY;COUNT=2
END:VEVENT
END:VCALENDAR`), "2027-03-07", "2027-03-16", tz);
  assert.deepEqual(localParts(events[1].end, tz), {date:"2027-03-15", time:"00:00"});
});
