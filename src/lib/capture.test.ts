import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_KINDS, assetCategory, captureKind, cleanDetails, dueState, monthsAfter, pinCode, stickerLines, summary, vendorNamed } from "./capture";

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
  const paint = captureKind("paint")!;
  assert.deepEqual(cleanDetails(paint, { brand: " Sherwin-Williams ", colorCode: "SW 7005", controls: "Water", sheen: "" }), { brand: "Sherwin-Williams", colorCode: "SW 7005" });
  assert.equal(summary(paint, { brand: "Sherwin-Williams", colorName: "Pure White", colorCode: "SW 7005", sheen: "Eggshell" }), "Sherwin-Williams · Pure White · SW 7005 · Eggshell");
  assert.equal(captureKind("nope"), null);
});

test("every kind has a name, questions and distinct keys", () => {
  for (const k of CAPTURE_KINDS) {
    assert.ok(k.name && k.plural && k.fields.length > 0);
    assert.equal(new Set(k.fields.map((f) => f.key)).size, k.fields.length);
  }
  assert.equal(pinCode(captureKind("shutoff")!, { controls: "Gas" }), "G");
  assert.equal(pinCode(captureKind("shutoff")!, {}), "V");
  assert.equal(pinCode(captureKind("roof")!, {}), "RA");
  assert.deepEqual(CAPTURE_KINDS.map((k) => `${k.id}:${k.home}`), ["extinguisher:asset", "inspection:task", "paint:location", "lamp:location", "shutoff:asset", "roof:location"]);
  assert.equal(assetCategory(captureKind("shutoff")!, { controls: "Electric" }), "Electrical");
  assert.equal(assetCategory(captureKind("extinguisher")!, {}), "Fire & life safety");
  assert.deepEqual(cleanDetails(captureKind("extinguisher")!, { lastInspected: "November 2025", type: "ABC" }), { type: "ABC" });
  assert.deepEqual(cleanDetails(captureKind("extinguisher")!, { lastInspected: "2025-11-01" }), { lastInspected: "2025-11-01" });
  assert.equal(stickerLines({ issuedBy: "Valley Elevator", number: "EL-1" }, "2026-01-10", (d) => d), "Last inspected 2026-01-10 by Valley Elevator.\nCertificate or permit number: EL-1.");
});

test("matching the company on a tag to a vendor", () => {
  const vendors = [{ name: "Valley Fire Protection" }, { name: "ABC" }];
  assert.equal(vendorNamed("Valley Fire Protection, Inc.", vendors)?.name, "Valley Fire Protection");
  assert.equal(vendorNamed("VALLEY FIRE", vendors)?.name, "Valley Fire Protection");
  assert.equal(vendorNamed("Rio Sprinkler", vendors), null);
  assert.equal(vendorNamed("ABC", vendors), null);
  assert.equal(stickerLines({ inspector: "J. Garza", license: "ECR-1234", companyPhone: "956-555-0100" }, "", (d) => d), "Inspector: J. Garza, license ECR-1234.\nPhone: 956-555-0100.");
});
