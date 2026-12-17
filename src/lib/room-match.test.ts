import assert from "node:assert/strict";
import { test } from "node:test";
import { matchRooms, parseAliases, plain } from "./room-match";

const rooms = [
  { id: "north", name: "North Building", parentId: null, aliases: [] },
  { id: "g1", name: "First Grade Room", parentId: "north", aliases: ["1st Grade", "Rm 104"] },
  { id: "nn", name: "Nursery", parentId: "north", aliases: [] },
  { id: "lobby", name: "Lobby", parentId: "north", aliases: [] },
  { id: "klobby", name: "Kids Lobby", parentId: "north", aliases: [] },
  { id: "south", name: "South Building", parentId: null, aliases: [] },
  { id: "sn", name: "Nursery", parentId: "south", aliases: [] },
  { id: "r1", name: "Room 1", parentId: "south", aliases: [] },
  { id: "r10", name: "Room 10", parentId: "south", aliases: [] },
];
const ids = (...t: string[]) => matchRooms(t, rooms).ids.sort();

test("finds rooms by name or nickname, whole words only", () => {
  assert.deepEqual(ids("North Building", "Rooms: 1st grade, Kids Lobby"), ["g1", "klobby"]);
  assert.deepEqual(ids("RM. 104"), ["g1"]);
  assert.deepEqual(ids("Room 10"), ["r10"]);
  assert.deepEqual(ids("Meet in the lobby"), ["lobby"]);
  assert.deepEqual(ids("<p>First&nbsp;Grade Room</p>"), ["g1"]);
});

test("a building named on its own is the place; named with a room it is just context", () => {
  assert.deepEqual(ids("South Building"), ["south"]);
  assert.deepEqual(ids("South Building, Room 1"), ["r1"]);
});

test("the same room name in two buildings needs the building", () => {
  assert.deepEqual(matchRooms(["Nursery"], rooms), { ids: [], unsure: ["nursery"] });
  assert.deepEqual(ids("South Building Nursery"), ["sn"]);
});

test("nothing recognised", () => {
  assert.deepEqual(matchRooms(["Off site: city park"], rooms), { ids: [], unsure: [] });
});

test("nicknames are tidied", () => {
  assert.deepEqual(parseAliases("1st Grade, Rm 104\n1st  grade\n-"), ["1st Grade", "Rm 104"]);
  assert.equal(plain("Parking lot & grounds"), "parking lot and grounds");
});

test("a group name means every room in it", () => {
  const groups = [{ id: "kw", name: "Kids wing", aliases: ["Children's ministry area"], roomIds: ["g1", "nn", "klobby", "gone"] }];
  assert.deepEqual(matchRooms(["North Building", "Kids Wing and Room 10"], rooms, groups).ids.sort(), ["g1", "klobby", "nn", "r10"]);
  assert.deepEqual(matchRooms(["childrens ministry area"], rooms, groups).ids.sort(), ["g1", "klobby", "nn"]);
  assert.deepEqual(matchRooms(["Children's Ministry Area"], rooms, groups).ids.sort(), ["g1", "klobby", "nn"]);
  assert.deepEqual(matchRooms(["Lobby only"], rooms, groups).ids, ["lobby"]);
});
