import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanArea, middle, svgPoints } from "./areas";

test("an outline needs at least three dots, all on the picture", () => {
  assert.equal(cleanArea("[]"), null);
  assert.equal(cleanArea(JSON.stringify([{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.1 }])), null);
  assert.equal(cleanArea(JSON.stringify([{ x: 0.1, y: 0.1 }, { x: 1.2, y: 0.1 }, { x: 0.2, y: 0.3 }])), null);
  assert.equal(cleanArea("not json"), null);
  assert.deepEqual(cleanArea(JSON.stringify([{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.1 }, { x: 0.123456, y: 0.3 }])), [
    { x: 0.1, y: 0.1 },
    { x: 0.2, y: 0.1 },
    { x: 0.1235, y: 0.3 },
  ]);
});

test("too many dots are refused", () => {
  assert.equal(cleanArea(Array.from({ length: 41 }, () => ({ x: 0.5, y: 0.5 }))), null);
});

test("the name goes in the middle of the shape", () => {
  const sq = [{ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.2 }, { x: 0.4, y: 0.6 }, { x: 0.2, y: 0.6 }];
  const m = middle(sq);
  assert.ok(Math.abs(m.x - 0.3) < 1e-9 && Math.abs(m.y - 0.4) < 1e-9);
  assert.equal(svgPoints(sq), "20,20 40,20 40,60 20,60");
});
