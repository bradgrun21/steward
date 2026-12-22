import assert from "node:assert/strict";
import { test } from "node:test";
import { groupEquipment } from "./equipment-groups";

const places = new Map([
  ["north", { id: "north", name: "North", parentId: null }],
  ["northRoom", { id: "northRoom", name: "Office", parentId: "north" }],
  ["west", { id: "west", name: "West End", parentId: null }],
  ["other", { id: "other", name: "North", parentId: null }],
]);
const assets = ["northRoom", "north", "west", null, "other"].map((locationId, index) =>
  ({ name: "Unit " + index, category: "HVAC", locationId }));

test("equipment counts include rooms and building-level units, keeping unnamed locations last", () => {
  const [hvac] = groupEquipment(assets, places, false);
  assert.equal(hvac.label, "HVAC");
  assert.equal(hvac.count, 5);
  assert.deepEqual(hvac.children.map(row => [row.key, row.items.length]), [
    ["north", 2], ["other", 1], ["west", 1], ["", 1],
  ]);
  assert.equal(hvac.children.at(-1)?.label, "No location set");
  assert.deepEqual(hvac.children[0].items, assets.slice(0, 2));
});

test("building-first drill-down only counts filtered rows and keeps the selected sort inside each type", () => {
  const rows = [assets[1], assets[0], { ...assets[1], category: "Electrical" }];
  const groups = groupEquipment(rows, places, true);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 3);
  assert.deepEqual(groups[0].children.map(s => s.label), ["Electrical", "HVAC"]);
  assert.deepEqual(groups[0].children[1].items, rows.slice(0, 2));
  assert.deepEqual(groupEquipment([], places, false), []);
});
