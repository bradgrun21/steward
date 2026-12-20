import assert from "node:assert/strict";
import { test } from "node:test";
import { planningBasis, planChanges } from "./apply-equipment";
import type { Finding } from "./equipment";

const unit = { estimatedOriginalCents: null, replacementCost: 1000, appliedResearch: [], purchaseCost: 950 };
const evidence = { note: "Unit only", quote: "new unit", url: "https://example.org/unit" };
const findings: Finding[] = [
  { ...evidence, topic: "Pricing", price: { period: "Original", year: 2020, cents: 90025, rank: 1 } },
  { ...evidence, topic: "Pricing", price: { period: "Replacement", year: 2026, cents: 120099, rank: 0 } },
  { ...evidence, topic: "Manuals" },
  { ...evidence, topic: "Parts", note: "Belt B42" },
  { ...evidence, topic: "Maintenance", note: "Inspect the belt every month" },
];
const date = "2026-12-20";
test("estimated original never modifies price paid or replacement", () => {
  const updated = { ...unit, ...planChanges(unit, "a", date, findings, [0]) };
  assert.equal(updated.purchaseCost, 950);
  assert.equal(updated.estimatedOriginalCents, 90025);
  assert.equal(updated.replacementCost, 1000);
});
test("only selected prices apply, with whole dollar replacement and stable references", () => {
  const updates = planChanges(unit, "a", date, findings, [1, 1, 3, 4]);
  assert.equal(updates.replacementCost, 1201);
  assert.equal(updates.appliedResearch.length, 3);
  assert.equal(updates.appliedResearch[1].note, "Belt B42");
  assert.equal(updates.appliedResearch[2].topic, "Maintenance");
  assert.equal(updates.appliedResearch[2].date, date);
  assert.equal(updates.estimatedOriginalCents, undefined);
});
test("preserve prior manuals, deduplicate repeated applications and retain source links", () => {
  const saved = planChanges(unit, "a", date, findings, [2], { 2: "manual.pdf" });
  const again = planChanges({ ...unit, ...saved }, "a", date, findings, [2, 0]);
  assert.equal(again.appliedResearch.length, 2);
  assert.equal(again.appliedResearch[0].pdf, "manual.pdf");
  const next = planChanges({ ...unit, ...again }, "b", date, findings, [2]);
  assert.equal(next.appliedResearch.length, 3);
  assert.equal(next.appliedResearch[2].url, evidence.url);
});
test("reject invalid selections and competing prices before applying any update", () => {
  for (const indices of [[], [19], [-1], [0.1], [0, 5], [1, 6]])
    assert.throws(() => planChanges(unit, "a", date, [...findings, ...findings], indices));
});

test("capital planning uses approved estimates only when no paid price exists", () => {
  assert.equal(planningBasis({ ...unit, estimatedOriginalCents: 79023 }), 950);
  assert.equal(planningBasis({ ...unit, estimatedOriginalCents: 79023, purchaseCost: null }), 790.23);
  assert.equal(planningBasis({ ...unit, purchaseCost: null }), 1000);
});
