import { test } from "node:test";
import assert from "node:assert/strict";
import { correctedCount, combineDraft, emptySpot, findBuilding, freshItem, ready, sameItem, submission, walkCache, type Extraction } from "./supply-walk";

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
  assert.equal(submission(first).notes,"Reported count: 5 rolls");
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
  assert.equal(walkCache.safeParse({time:Date.now(), location:place,rows:[first],current:next}).success,true);
});
test("clear count corrections preserve units and leave shelf numbers alone", () => {
  assert.equal(correctedCount("Actually, six.", "5 rolls"),"6 rolls");
  assert.equal(correctedCount("Make that one box", "five rolls"),"1 box");
  assert.equal(correctedCount("2", "1 box"),"2 boxes");
  assert.equal(correctedCount("Shelf three", "5 rolls"), null);
  assert.equal(correctedCount("55 gallon", "2 rolls"), null);
  assert.equal(correctedCount("six", ""), null);
});
