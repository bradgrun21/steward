import assert from "node:assert/strict";
import { test } from "node:test";
import { BOOK_KINDS, bookKind, cleanDetails, dueState, monthsAfter, pinCode, summary } from "./book";

test("a year after, with month ends handled", () => {
  assert.equal(monthsAfter("2026-03-15", 12), "2027-03-15");
  assert.equal(monthsAfter("2024-02-29", 12), "2025-02-28");
  assert.equal(monthsAfter("2026-01-31", 1), "2026-02-28");
  assert.equal(monthsAfter("2026-11-30", 6), "2027-05-30");
});

test("due dates: overdue, within 30 days, or fine", () => {
  assert.equal(dueState(null, "2026-12-15"), null);
  assert.equal(dueState("2026-12-14", "2026-12-15"), "overdue");
  assert.equal(dueState("2026-12-15", "2026-12-15"), "soon");
  assert.equal(dueState("2027-01-15", "2026-12-15"), "soon");
  assert.equal(dueState("2027-01-16", "2026-12-15"), "ok");
});

test("only the kind's own answers are kept", () => {
  const paint = bookKind("paint")!;
  assert.deepEqual(cleanDetails(paint, { brand: " Sherwin-Williams ", colorCode: "SW 7005", controls: "Water", sheen: "" }), { brand: "Sherwin-Williams", colorCode: "SW 7005" });
  assert.equal(summary(paint, { brand: "Sherwin-Williams", colorName: "Pure White", colorCode: "SW 7005", sheen: "Eggshell" }), "Sherwin-Williams · Pure White · SW 7005 · Eggshell");
  assert.equal(bookKind("nope"), null);
});

test("every kind has a name, questions and distinct keys", () => {
  for (const k of BOOK_KINDS) {
    assert.ok(k.name && k.plural && k.fields.length > 0);
    assert.equal(new Set(k.fields.map((f) => f.key)).size, k.fields.length);
  }
  assert.equal(pinCode(bookKind("shutoff")!, { controls: "Gas" }), "G");
  assert.equal(pinCode(bookKind("shutoff")!, {}), "V");
  assert.equal(pinCode(bookKind("roof")!, {}), "RA");
});
