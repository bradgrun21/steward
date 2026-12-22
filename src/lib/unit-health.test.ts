import { test } from "node:test";
import assert from "node:assert/strict";
import { health, healthSummary, type Entry, type Review } from "./unit-health";
const today = "2026-06-02";
const row: Entry = {
  key: "a",
  order: "1",
  number: 1,
  description: "Belt",
  date: "2026-06-01",
  cents: 10000,
  pm: true,
  due: "2026-06-01",
  completed: "2026-06-01",
};
const review: Review = {
  condition: "excellent",
  inspected: today,
  items: {
    a: { category: "preventive", component: "belt", installed: row.date },
    b: { category: "repair" },
    c: { category: "major" },
    d: { category: "upgrade" },
  },
};
const assess = (rows: Entry[]) => health(rows, review, today, 5, 10, 1000);
test("working parts and upgrades do not reduce health", () => {
  const h = assess([row, { ...row, key: "d" }]);
  assert.equal(h.score, 92);
  assert.equal(h.spending.repair, 0);
  assert.equal(h.factors[0].name, "Equipment age");
  assert.equal(h.classified[0].component, "belt");
});
test("a mixed job counts one major failure, one scheduled visit and only corrective charges", () => {
  const h = assess([row, { ...row, key: "b" }, { ...row, key: "c" }]);
  assert.equal(h.score, 72);
  assert.equal(h.spending.repair, 20000);
  assert.equal(h.factors.find((f) => f.name === "Scheduled maintenance")?.records.length, 1);
});
test("missing evidence produces a range, not a perfect rating", () => {
  assert.deepEqual(health([], {}, today, null, null, null).range, [0, 100]);
  const h = assess([{ ...row, key: "unknown" }]);
  assert.equal(h.score, null);
  assert.deepEqual(h.range, [47, 92]);
});
test("failure ages out but spending remains", () => {
  const h = assess([row, { ...row, key: "b", order: "2", date: "2024-01-01", pm: false }]);
  assert.equal(h.score, 87);
});
test("late service loses maintenance points independently of work type", () => {
  assert.equal(assess([{ ...row, completed: today }]).score, 77);
  assert.equal(assess([{ ...row, completed: null, due: today }]).score, null);
});
test("deductions are capped and stale assessments expire", () => {
  const h = health([{ ...row, key: "c", cents: 500000 }], { ...review, inspected: "2024-02-01" }, today, 28, 10, 1000);
  assert.equal(h.lost, 65);
  assert.equal(h.score, null);
});

const unit = { installDate: "2021-06-01", expectedLifeYears: 10, replacementCost: 1000, healthReview: review };

test("directory and map show existing health scores and historical spending", () => {
  const summary = healthSummary(unit, [row], today);
  assert.equal(summary.label, "92/100");
  assert.equal(summary.band, "Maintain");
  assert.equal(summary.loss, "Equipment age");
  const mixed = healthSummary(unit, [row, { ...row, key: "b" }, { ...row, key: "c" }], today);
  assert.equal(mixed.label, "72/100");
  assert.equal(mixed.band, "Monitor");
  assert.equal(mixed.repairCents, 20000);
  assert.equal(mixed.pending, 0);
});

test("health summaries distinguish incomplete history from a current critical assessment", () => {
  const partial = healthSummary(unit, [{ ...row, key: "unknown" }, { ...row, key: "c", cents: null }], today);
  assert.equal(partial.band, "Incomplete");
  assert.equal(partial.pending, 2);
  const critical = { condition: "critical", inspected: today } as const;
  assert.equal(healthSummary({ ...unit, healthReview: critical }, [], today).band, "Review");
  assert.equal(healthSummary({ ...unit, healthReview: { ...critical, inspected: "2024-06-01" } }, [], today).band, "Incomplete");
});
