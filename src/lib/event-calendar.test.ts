import test from "node:test";
import assert from "node:assert/strict";
import {
  calendarGroups,
  moveDate,
  period,
  type CalendarRow,
} from "./event-calendar";

test("Sunday weeks and month boundaries stay on local calendar dates", () => {
  assert.deepEqual(period("2026-12-31", "Week"), [
    "2026-12-27",
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
  ]);
  assert.equal(moveDate("2028-01-31", "Month", 1), "2028-02-29");
  assert.equal(moveDate("2027-03-14", "Week", -1), "2027-03-07");
  assert.equal(period("2027-05-16", "Month").length, 42);
  assert.equal(period("2026-02-10", "Month").length, 28);
  assert.equal(period("2027-03-14", "Month")[0], "2027-02-28");
});

test("Week of Prayer and overnight work are grouped once per occupied date and keep the same checklist", () => {
  const row: CalendarRow = {
    id: "1",
    eventKey: "key",
    title: "Week of Prayer",
    allDay: true,
    day: "2027-01-29",
    end: "2027-02-04",
    hidden: false,
    manual: false,
    campus: "Mission",
    location: "North",
    time: "All day",
    status: "Ready",
    ready: true,
    percent: 100,
    done: 1,
    total: 1,
    detail: "",
    jobs: [
      {
        id: "task",
        title: "Doors",
        done: true,
        teardown: false,
        owner: "Sam",
        when: "",
        shared: false,
      },
    ],
  };
  for (const mode of ["Week", "Month"] as const) {
    const map = calendarGroups(
      [
        row,
        { ...row, id: "2", hidden: true },
        {
          ...row,
          id: "3",
          day: "2027-02-03",
          end: "2027-02-04",
          allDay: false,
        },
      ],
      period("2027-02-03", mode),
    );
    assert.equal(map.get("2027-01-31")!.length, 1);
    assert.equal(map.get("2027-02-01")![0].jobs, row.jobs);
    assert.deepEqual(
      map.get("2027-02-04")!.map((r) => r.id),
      ["1", "3"],
    );
    assert.equal(map.get("2027-02-05")!.length, 0);
  }
});
