import assert from "node:assert/strict";
import { test } from "node:test";
import { cleaningSpot, dueSpot } from "./map-layer";
import { eventsEnabled } from "./events-switch";
import { allowedLayers } from "./map-data";
test("map layers require access to their underlying screens", () => {
  const cleaning = eventsEnabled ? ["cleaning"] : [];
  assert.deepEqual(allowedLayers([]), ["health", "service", ...cleaning]);
  assert.deepEqual(allowedLayers(["assets"]), cleaning);
  assert.deepEqual(allowedLayers(["calendar", "invoices", "maintenance"]), ["service"]);
  assert.deepEqual(allowedLayers(["locations", "compliance", "maintenance"]), ["health"]);
  assert.deepEqual(allowedLayers(["calendar", "work-orders", "maintenance", "compliance"]), []);
});
test("service uses the same 30 day window as recurring work", () => {
  const today = "2026-12-31";
  assert.equal(dueSpot("2026-12-25", today).badge, "6d late");
  assert.equal(dueSpot(today, today).badge, "Today");
  assert.equal(dueSpot("2027-01-30", today).tone, 1);
  assert.equal(dueSpot("2027-01-31", today).tone, 2);
  assert.equal(dueSpot(undefined, today).tone, 3);
});
test("cleaning respects removal, review, date and completion", () => {
  assert.equal(cleaningSpot(false, true, true, true).tone, 3);
  assert.equal(cleaningSpot(true, false, false, true).badge, "Review");
  assert.equal(cleaningSpot(true, false, true, false).badge, "Pending");
  assert.equal(cleaningSpot(true, false, true, true).badge, "Late");
  assert.equal(cleaningSpot(true, true, true, true).badge, "Done");
});
