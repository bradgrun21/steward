import assert from "node:assert/strict";
import { test } from "node:test";
import { lastFullMonth, monthName, monthRange, shiftMonth, summarize, type ReportJob } from "./report-math";

const job = (o: Partial<ReportJob>): ReportJob => ({ id: "x", number: 1, title: "t", status: "done", source: "staff", category: null, building: null, vendor: null, recurring: false, required: false, opened: "2026-11-02", closed: "2026-11-04", billed: null, billedOn: null, ...o });

test("month helpers", () => {
  assert.deepEqual(monthRange("2026-12"), { start: "2026-12-01", end: "2027-01-01" });
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(lastFullMonth("2026-12-17"), "2026-11");
  assert.equal(monthName("2026-11"), "November 2026");
});

test("monthly summary counts work and money in the right month", () => {
  const s = summarize(
    [
      job({ billed: 300, billedOn: "2026-11-04", category: "HVAC", building: "Gym", vendor: "Cool Air" }),
      job({ opened: "2026-10-20", closed: "2026-11-10", recurring: true, required: true, billed: 100, billedOn: "2026-11-10", category: "HVAC", building: "Gym" }),
      job({ opened: "2026-11-28", closed: "2026-12-02", source: "text" }), // opened in November, closed after
      job({ opened: "2026-09-01", closed: null, status: "open" }), // still waiting
      job({ opened: "2026-11-05", status: "cancelled", closed: null }),
      job({ opened: "2026-10-01", closed: "2026-10-03", billed: 50, billedOn: "2026-10-03" }), // last month
    ],
    "2026-11",
  );
  assert.deepEqual(s.byLocation, [
    { name: "Gym", finished: 2, open: 0, spend: 400, yearToDate: 400 },
    { name: "No location", finished: 0, open: 2, spend: 0, yearToDate: 50 },
  ]);
  assert.equal(s.opened, 2);
  assert.equal(s.completed, 2);
  assert.equal(s.carried, 2);
  assert.equal(s.oldest[0].opened, "2026-09-01");
  assert.equal(s.avgDays, 11.5);
  assert.equal(s.visits, 1);
  assert.equal(s.inspections, 1);
  assert.equal(s.spend, 400);
  assert.equal(s.lastMonth, 50);
  assert.equal(s.yearToDate, 450);
  assert.deepEqual(s.byTrade, [{ name: "HVAC", amount: 400, count: 2 }]);
  assert.deepEqual(s.byVendor.map((v) => v.name), ["Cool Air", "No vendor"]);
  assert.deepEqual(s.requests, [{ name: "staff", amount: 0, count: 1 }, { name: "text", amount: 0, count: 1 }]);
});
