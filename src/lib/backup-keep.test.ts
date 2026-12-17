import assert from "node:assert/strict";
import { test } from "node:test";
import { keepDates } from "./backup-keep";

test("keeps two weeks of daily copies and one per month before that", () => {
  const dates: string[] = [];
  for (let t = Date.parse("2026-01-01T00:00:00Z"); t <= Date.parse("2026-12-17T00:00:00Z"); t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
  const keep = keepDates(dates, "2026-12-17");
  assert.ok(keep.has("2026-12-17") && keep.has("2026-12-04"));
  assert.ok(!keep.has("2026-12-03") && !keep.has("2026-11-15"));
  assert.ok(keep.has("2026-12-01") && keep.has("2026-11-01") && keep.has("2026-01-01"));
  assert.equal(keep.size, 14 + 12);
});

test("drops monthly copies older than a year, and never today's", () => {
  const keep = keepDates(["2025-06-01", "2026-12-17"], "2026-12-17");
  assert.deepEqual([...keep], ["2026-12-17"]);
});
