import assert from "node:assert/strict";
import { test } from "node:test";
import { typicalLife } from "./typical-life";

test("the kind of equipment in the name decides the figure", () => {
  assert.equal(typicalLife({ name: "Rooftop unit 3 (Sanctuary)", category: "HVAC" })?.years, 15);
  assert.equal(typicalLife({ name: "RTU-2", category: "HVAC" })?.years, 15);
  assert.equal(typicalLife({ name: "Tankless water heater", category: "Plumbing" })?.years, 20);
  assert.equal(typicalLife({ name: "Water heater (Kitchen)", category: "Plumbing" })?.years, 12);
  assert.equal(typicalLife({ name: "Walk-in freezer", category: "Kitchen" })?.years, 15);
  assert.equal(typicalLife({ name: "Lobby AED", category: "Fire & life safety" })?.years, 8);
});

test("falls back to the category, and gives nothing when there is nothing to go on", () => {
  assert.deepEqual(typicalLife({ name: "Unit 7", category: "Electrical" }), { years: 25, basis: "typical for Electrical equipment" });
  assert.equal(typicalLife({ name: "Thing", category: "Other" }), null);
  assert.equal(typicalLife({}), null);
});
