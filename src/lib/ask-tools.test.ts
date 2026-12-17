import assert from "node:assert/strict";
import { test } from "node:test";
import { filterJobs, findJobs, readQuery, spending, type AskJob } from "./ask-tools";

const job = (o: Partial<AskJob>): AskJob => ({
  id: "x", number: 1, title: "Fix leak", description: null, status: "done", priority: "normal", trade: "Plumbing", place: "Main Building > Kitchen", unit: null, unitCode: null,
  vendor: "Valley Plumbing", opened: "2026-03-02", closed: "2026-03-04", cents: 38500, invoiceDate: "2026-03-05", ...o,
});
const jobs = [
  job({}),
  job({ number: 2, title: "RTU-1 not cooling", trade: "HVAC", vendor: "Cool Air", unit: "RTU-1", place: "Kids Building", cents: 120000, opened: "2026-06-10", closed: "2026-06-11", invoiceDate: "2026-06-12" }),
  job({ number: 3, title: "Weeds by sign", trade: "Grounds", vendor: null, status: "open", closed: null, cents: null, invoiceDate: null, opened: "2026-12-01" }),
];

test("a query is tidied and limits are capped", () => {
  const q = readQuery({ text: " leak ", from: "2026-01-01", to: "last week", limit: 9999, status: 5 });
  assert.deepEqual(q, { text: "leak", status: undefined, vendor: undefined, place: undefined, trade: undefined, unit: undefined, from: "2026-01-01", to: undefined, limit: 40 });
});

test("jobs filter by words, vendor, place, status and dates", () => {
  assert.deepEqual(filterJobs(jobs, { text: "cooling rtu" }).map((j) => j.number), [2]);
  assert.deepEqual(filterJobs(jobs, { vendor: "valley" }).map((j) => j.number), [1]);
  assert.deepEqual(filterJobs(jobs, { place: "kids" }).map((j) => j.number), [2]);
  assert.deepEqual(filterJobs(jobs, { status: "open" }).map((j) => j.number), [3]);
  assert.deepEqual(filterJobs(jobs, { from: "2026-06-01", to: "2026-06-30" }).map((j) => j.number), [2]);
  assert.equal(findJobs(jobs, { limit: 1 }).total, 3);
  assert.equal(findJobs(jobs, { limit: 1 }).work_orders.length, 1);
});

test("spending adds up recorded bills only", () => {
  const all = spending(jobs, {}, "trade");
  assert.equal(all.total, 1585);
  assert.equal(all.bills, 2);
  assert.deepEqual(all.groups[0], { name: "HVAC", total: 1200, jobs: 1 });
  assert.deepEqual(spending(jobs, { from: "2026-03-01", to: "2026-03-31" }, "vendor").groups, [{ name: "Valley Plumbing", total: 385, jobs: 1 }]);
  assert.deepEqual(spending(jobs, {}, "place").groups.map((g) => g.name), ["Kids Building", "Main Building"]);
  assert.deepEqual(spending(jobs, {}, "month").groups.map((g) => g.name), ["2026-03", "2026-06"]);
});
