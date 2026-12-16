import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeReading } from "./merge-reading";

test("a second photo fills blanks and leaves what's there", () => {
  const form = { title: "Extinguisher: lobby", d_type: "", d_size: "", d_lastInspected: "2026-03-01", notes: "Voltage: 208\nBuilt 2019" };
  assert.deepEqual(mergeReading(form, { title: "Fire extinguisher", d_type: "ABC dry chemical", d_size: " 5 lb ", d_lastInspected: "2020-01-01", notes: "built 2019\nRefrigerant: R-410A", d_other: "x" }), {
    d_type: "ABC dry chemical",
    d_size: "5 lb",
    notes: "Voltage: 208\nBuilt 2019\nRefrigerant: R-410A",
  });
  assert.deepEqual(mergeReading(form, { d_type: "", notes: "Built 2019" }), {});
  assert.deepEqual(mergeReading({ notes: "" }, { notes: "Size: 5 lb" }), { notes: "Size: 5 lb" });
});
