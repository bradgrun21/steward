import { test } from "node:test";
import assert from "node:assert/strict";
import { directionsFor, findSupplies, walkSupplies } from "./walk-find";
import type { Item } from "./inventory";

const south = { id: "south", campus: "Mission Campus", name: "South Building" };
const storage = { id: "rack", name: "Rack A", room: "Office", label: "Office · Rack A",
  approved: true, buildingId: south.id, locationId: "office" };
const paper: Item = { quantity: null, unit: "", purchaseUrls: [], hasPhoto: false, restricted: false,
  usedIn: [], extraStock: [], revision: 0, id: "paper", name: "Jumbo toilet tissue", buildingId: south.id,
  storageId: storage.id, spot: "Shelf 1", notes: "", state: "approved", category: "Cleaning", replaces: null };

test("staff supply search returns only approved items with valid permitted locations", () => {
  const hidden = [
    { ...paper, state: "pending" }, { ...paper, state: "rejected" }, { ...paper, state: "archived" },
    { ...paper, buildingId: "west" }, { ...paper, storageId: "missing" },
  ];
  assert.deepEqual(walkSupplies(hidden, [south], [storage]), []);
  assert.deepEqual(walkSupplies([paper], [south], [{ ...storage, approved: false }]), []);
  assert.deepEqual(walkSupplies([paper], [south], [{ ...storage, buildingId: "west" }]), []);
});

test("spoken supply questions resolve names, storage and aliases while preserving part and shelf distinctions", () => {
  const index = walkSupplies([paper, { ...paper, id: "bag", name: "55-gallon trash liners" },
    { ...paper, id: "battery", name: "AAA batteries", storageId: null, spot: "Shelf 10" }], [south], [storage]);
  const find = (text: string) => findSupplies(index, text).map(s => s.id);
  assert.deepEqual(find("Where’s the big toilet paper?"), ["paper"]);
  assert.deepEqual(find("where do we keep TP in South Building?"), ["paper"]);
  assert.deepEqual(find("Where can I find the garbage bags?"), ["bag"]);
  assert.deepEqual(find("office rack A shelf 1"), ["paper", "bag"]);
  assert.deepEqual(find("AA batteries"), []);
  assert.deepEqual(find("triple A batteries"), ["battery"]);
  assert.deepEqual(find(""), []);
  assert.equal(directionsFor(index[0]), "Jumbo toilet tissue. Mission Campus. South Building. Office, Rack A, Shelf 1");
});
