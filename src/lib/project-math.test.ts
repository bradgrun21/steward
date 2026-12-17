import assert from "node:assert/strict";
import { test } from "node:test";
import { bar, marker, projectSum, timelineSpan } from "./project-math";

test("initial against actual, line by line", () => {
  const lines = [
    { id: "a", name: "Flooring", initialCents: 1200000, actualCents: null },
    { id: "b", name: "Electrical", initialCents: 400000, actualCents: 450000 },
    { id: "c", name: "Paint", initialCents: 300000, actualCents: null },
    { id: "d", name: "Permit", initialCents: null, actualCents: 25000 },
  ];
  const docs = [
    { lineId: "a", kind: "quote", amountCents: 1200000 },
    { lineId: "a", kind: "quote", amountCents: 1500000 }, // a losing quote changes nothing
    { lineId: "a", kind: "invoice", amountCents: 600000 },
    { lineId: "a", kind: "invoice", amountCents: 700000 },
    { lineId: null, kind: "invoice", amountCents: 9900 },
    { lineId: "b", kind: "photo", amountCents: null },
  ];
  const s = projectSum(lines, docs);
  assert.ok(s.lines.every((l) => l.parts.length === 0));
  assert.deepEqual(s.lines.map((l) => [l.name, l.initial, l.actual, l.over, l.invoices]), [
    ["Flooring", 1200000, 1300000, 100000, 2],
    ["Electrical", 400000, 450000, 50000, 0],
    ["Paint", 300000, null, null, 0],
    ["Permit", null, 25000, null, 0],
    ["Invoices not on a line", null, 9900, null, 1],
  ]);
  assert.equal(s.initial, 1900000);
  assert.equal(s.actual, 1784900);
  assert.equal(s.stillToCome, 300000);
  assert.equal(s.lines[0].quotes, 2);
});

test("an empty project adds up to nothing", () => {
  assert.deepEqual(projectSum([], []), { lines: [], initial: 0, actual: 0, over: 0, stillToCome: 0 });
});

test("timeline bars", () => {
  const span = timelineSpan(["2027-01-11", null, "2027-01-01", "2027-01-20"])!;
  assert.deepEqual(span, { from: "2027-01-01", to: "2027-01-20", days: 20 });
  assert.deepEqual(bar(span, "2027-01-01", "2027-01-10"), { left: 0, width: 50 });
  assert.deepEqual(bar(span, "2027-01-11", "2027-01-20"), { left: 50, width: 50 });
  assert.deepEqual(bar(span, "2027-01-20", "2027-01-20"), { left: 95, width: 5 });
  assert.equal(marker(span, "2027-02-01"), null);
  assert.equal(marker(span, "2027-01-01"), 2.5);
  assert.equal(timelineSpan([null]), null);
});

test("a line broken out into parts takes its figures from them", () => {
  const lines = [
    { id: "f", name: "Flooring", parentId: null, initialCents: 1200000, actualCents: null },
    { id: "m", name: "Materials", parentId: "f", initialCents: 800000, actualCents: 820000 },
    { id: "l", name: "Labor", parentId: "f", initialCents: 450000, actualCents: null },
    { id: "e", name: "Electrical", parentId: null, initialCents: 400000, actualCents: null },
    { id: "x", name: "Fixtures", parentId: "e", initialCents: null, actualCents: null }, // no figures yet: the line keeps its own
  ];
  const docs = [
    { lineId: "l", kind: "invoice", amountCents: 100000 },
    { lineId: "f", kind: "invoice", amountCents: 5000 }, // filed on the line itself, e.g. a delivery fee
    { lineId: "m", kind: "quote", amountCents: 800000 },
  ];
  const s = projectSum(lines, docs);
  const f = s.lines[0];
  assert.deepEqual([f.initial, f.actual, f.over, f.invoices, f.quotes], [1250000, 925000, -325000, 2, 1]);
  assert.deepEqual(f.parts.map((p) => [p.name, p.initial, p.actual]), [["Materials", 800000, 820000], ["Labor", 450000, 100000]]);
  assert.deepEqual([s.lines[1].initial, s.lines[1].actual, s.lines[1].parts.length], [400000, null, 1]);
  assert.equal(s.initial, 1650000);
  assert.equal(s.actual, 925000);
  assert.equal(s.stillToCome, 400000);
});
