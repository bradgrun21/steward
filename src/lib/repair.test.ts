import { test } from "node:test";
import assert from "node:assert/strict";
import { snapshot, compareRepair } from "./repair";
import type { Entry } from "./unit-health";
const today = "2026-06-02";
const unit = {
  id: "a",
  name: "Roof",
  installDate: "2024-06-01",
  expectedLifeYears: 10,
  replacementCost: 10000,
  healthReview: {
    condition: "good",
    inspected: today,
    items: { belt: { category: "preventive" }, motor: { category: "major" }, fan: { category: "repair" } },
  },
} as const;
const belt: Entry = {
  key: "belt",
  number: 1,
  order: "1",
  description: "Belt",
  date: today,
  cents: 20000,
  completed: today,
  pm: true,
  due: today,
};
const motor = { ...belt, key: "motor", order: "2", cents: 100000, pm: false };
const base = snapshot(unit, [belt], today);
test("dashboard uses existing score and keeps incomplete records separate", () => {
  assert.equal(base.band, "Maintain");
  assert.equal(snapshot(unit, [], today).band, "Incomplete");
  assert.equal(
    snapshot({ ...unit, healthReview: { condition: "critical", inspected: today } }, [], today).band,
    "Review",
  );
});
test("current order excluded once including all split lines and preventive charges", () => {
  const s = snapshot(unit, [belt, motor, { ...motor, key: "fan" }, { ...belt, order: "2" }], today, "2");
  assert.equal(s.prior, 0);
  assert.equal(s.jobs, 0);
  assert.equal(s.current.length, 2);
  assert.equal(s.label, base.label);
});
test("review cutoffs use exact cents and equipment-only price", () => {
  assert.equal(compareRepair(base, 249999)?.title, "Repair looks reasonable");
  assert.equal(compareRepair(base, 250000)?.title, "Review the repair");
  assert.equal(compareRepair(base, 500000)?.title, "Get a replacement quote");
  assert.equal(compareRepair({ ...base, age: 8 }, 250000)?.title, "Get a replacement quote");
  assert.equal(compareRepair({ ...base, age: 9 }, 1000)?.title, "Review the repair");
});
test("prior corrective costs, repeat failures and low health flag a quarter-price repair", () => {
  for (const risk of [{ prior: 500000 }, { jobs: 2 }, { upper: 59 }])
    assert.equal(compareRepair({ ...base, ...risk }, 250000)?.title, "Get a replacement quote");
  assert.equal(snapshot(unit, [motor, { ...motor, key: "fan" }], today).jobs, 1);
});
test("missing price, incomplete history and critical condition avoid false reassurance", () => {
  assert.equal(compareRepair({ ...base, replacement: 0 }, 100)?.percent, null);
  assert.equal(compareRepair({ ...base, critical: true, replacement: 0 }, 100)?.title, "Inspect before deciding");
  assert.equal(compareRepair({ ...base, rating: "Incomplete" }, 100)?.title, "Review the repair");
  assert.equal(compareRepair(base, -100), null);
});
