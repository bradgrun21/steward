import assert from "node:assert/strict";
import { test } from "node:test";
import { reportNote, type ReportReading } from "./report-rules";

const task = { title: "Annual backflow test", nextDueDate: "2027-03-02", intervalValue: 1, intervalUnit: "year" as const };
const read = (r: Partial<ReportReading>): ReportReading => ({ readable: true, inspectionDate: null, nextDueDate: null, result: "pass", issues: [], unsure: [], ...r });
const today = "2026-12-17";

test("a clean pass that matches the schedule only leaves a history line", () => {
  const n = reportNote(read({ inspectionDate: "2026-03-02" }), task, today)!;
  assert.equal(n.note, null);
  assert.match(n.event, /passed, dated Mar 2, 2026/);
});

test("the report's own next date wins over counting forward", () => {
  const n = reportNote(read({ inspectionDate: "2026-12-10", nextDueDate: "2027-11-30" }), task, today)!;
  assert.equal(n.note?.nextDueDate, "2027-11-30");
  assert.match(n.note!.detail, /The report says the next one is due Nov 30, 2027\. The schedule says Mar 2, 2027/);
});

test("with no printed date, it counts on from the inspection date", () => {
  const n = reportNote(read({ inspectionDate: "2026-12-10" }), task, today)!;
  assert.equal(n.note?.nextDueDate, "2027-12-10");
  assert.match(n.note!.detail, /Counting on from Dec 10, 2026/);
});

test("problems are raised even when the date is fine", () => {
  const n = reportNote(read({ inspectionDate: "2026-03-02", result: "fail", issues: ["Relief valve leaking", " "] }), task, today)!;
  assert.equal(n.note?.nextDueDate, null);
  assert.match(n.note!.title, /did not pass on Mar 2, 2026/);
  assert.match(n.note!.detail, /Relief valve leaking\./);
});

test("made-up or impossible dates are ignored", () => {
  // an inspection in the future, and a next date before the inspection
  assert.equal(reportNote(read({ inspectionDate: "2027-05-01" }), task, today)!.note, null);
  assert.equal(reportNote(read({ inspectionDate: "2026-12-10", nextDueDate: "2026-01-01" }), task, today)!.note?.nextDueDate, "2027-12-10");
  assert.equal(reportNote(read({ inspectionDate: "not a date" }), task, today)!.note, null);
  assert.equal(reportNote(read({ readable: false }), task, today), null);
});
