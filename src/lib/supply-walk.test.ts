import { test } from "node:test";
import assert from "node:assert/strict";
import { correctedCount, combineDraft, draftCategory, emptySpot, findBuilding, freshItem, observedStock, ready, sameItem,
  spokenObservation, stockDetails, submission, walkCache, type Extraction } from "./supply-walk";

const buildings = ["West End", "South Building", "Edinburg"].map(name => ({ id: crypto.randomUUID(), name, campus: name }));
const sample: Extraction = {name: "Jumbo toilet paper", category: "Cleaning", observed: "5 rolls", notes: "", spot:"By the back entrance", building: "south"};

test("walk maps names without relying on array order or guessing missing sites", () => {
  assert.equal(findBuilding("Building two", buildings)?.id, buildings[1].id);
  assert.equal(findBuilding("Edinburgh", buildings)?.id, buildings[2].id);
  assert.equal(findBuilding("South or West", buildings), undefined);
  assert.equal(findBuilding("north", buildings), undefined);
});
test("walk preserves location, only carries the reported count, and clears old storage when moving", () => {
  const first = combineDraft(freshItem(emptySpot), sample, buildings);
  assert.equal(first.buildingId, buildings[1].id);
  assert.ok(ready(first));
  assert.equal(submission(first).notes, "");
  assert.equal(submission(first).quantity, 5);
  assert.equal(submission(first).unit, "rolls");
  const place = {spot: first.spot, buildingId:first.buildingId, storageId:crypto.randomUUID()};
  const next = combineDraft(freshItem(place), {...sample, name:"Liners", observed:"", spot:"", building:null},buildings);
  assert.equal(next.storageId,place.storageId);
  assert.equal(next.spot,first.spot);
  assert.equal(submission(next).notes,"");
  const moved = combineDraft(next, {...sample, building:"edinburg", spot:""},buildings);
  assert.equal(moved.storageId,null);
  assert.equal(moved.spot,"");
  assert.equal(ready(moved),false);
  assert.equal(sameItem(first,{...first,name:" JUMBO  toilet paper "}),true);
  assert.equal(sameItem(first,moved),false);
  assert.equal(sameItem({...first, extraStock: [moved]}, moved), true);
  assert.equal(walkCache.safeParse({time:Date.now(), location:place,rows:[first],current:next}).success,true);
});
test("clear count corrections preserve units and leave shelf numbers alone", () => {
  assert.equal(correctedCount("Actually, six.", "5 rolls"),"6 rolls");
  assert.equal(correctedCount("Make that one box", "five rolls"),"1 box");
  assert.equal(correctedCount("2", "1 box"),"2 boxes");
  assert.equal(correctedCount("Shelf three", "5 rolls"), null);
  assert.equal(correctedCount("55 gallon", "2 rolls"), null);
  assert.equal(correctedCount("six", ""), null);
  assert.equal(correctedCount("1.5 rolls", "2 rolls"), null);
  assert.equal(correctedCount("three", "1 battery"), "3 batteries");
});

test("counts survive old and new cached walks without mistaking package sizes for stock", () => {
  const location = { buildingId: buildings[1].id, storageId: null, spot: "Closet" };
  const legacy = {...freshItem(location), name:"Toilet paper", observed:"five rolls", category:"Cleaning"};
  const second = {...legacy, observed: "3 sleeves", stock: {quantity: 3, unit: "sleeves"}};
  const cache = walkCache.parse({time:Date.now(), location, current:null, rows:[legacy, second]});
  assert.equal(submission(cache.rows[0]).quantity, 5);
  assert.equal(submission(cache.rows[1]).quantity, 3);
  assert.equal(submission(cache.rows[1]).unit, "sleeves");
  assert.deepEqual(observedStock("0 boxes"), {quantity:0, unit:"boxes"});
  for(const text of ["200 ct","13 gallons","90 bags per box","4-6 boxes","1.5 cases","1000000","about five"]) {
    const details = stockDetails({observed:text, notes:"Keep dry"});
    assert.equal(details.quantity, null);
    assert.ok(details.notes.includes(text) && details.notes.includes("Keep dry"));
  }
});

test("spoken counts must match the staff description, and common trash liners draft as cleaning", () => {
  assert.equal(spokenObservation("5 rolls", "I see five rolls on the upper shelf."), "5 rolls");
  for (const [count, text] of [
    ["13","13 gallons"], ["90 bags","90 bags per box"], ["90","90 bags per box"], ["200","200 ct"],
    ["2","Shelf 2"], ["5","1.5"], ["2","12 boxes"], ["2 boxes",""], ["5","about five"],
  ]) assert.equal(spokenObservation(count, text), "");
  assert.equal(draftCategory("Member's Mark Power Flex 13 Gallon Tall Kitchen Bags, 200 ct", "Batteries"), "Cleaning");
  assert.equal(draftCategory("Member's Mark Power Flex Large Trash Bags 33 gal", "Tools"), "Cleaning");
  assert.equal(draftCategory("Kitchen table", "Furniture"), "Furniture");
});
