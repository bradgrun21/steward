import assert from "node:assert/strict";
import { test } from "node:test";
import { checklist, dueStatus, itemDone, itemsFor, looseEnds, nextDue, sectionProgress, sectionsFor, type Answer } from "./checklist";

const list = checklist();
const section = (id: string) => list.sections.find((s) => s.id === id)!;
const answer = (a: Partial<Answer> & { itemId: string }): Answer => ({
  id: a.itemId + (a.seq ?? 0),
  sectionId: "",
  seq: 0,
  name: null,
  result: null,
  failedChecks: [],
  capture: {},
  lastDone: {},
  later: [],
  note: null,
  priority: null,
  photos: [],
  ...a,
});

test("questions that need a feature are left out without it", () => {
  const ids = (f: string[]) => itemsFor(section("life_safety"), f).map((i) => i.id);
  assert.ok(!ids([]).includes("ls_sprinklers"));
  assert.ok(!ids([]).includes("ls_fdc_knox"));
  assert.ok(!ids([]).includes("ls_fire_alarm"));
  assert.ok(ids([]).includes("ls_extinguisher"));
  assert.ok(ids(["sprinklers"]).includes("ls_sprinklers"));
  assert.ok(ids(["sprinklers"]).includes("ls_fdc_knox"));
  assert.ok(!ids(["sprinklers"]).includes("ls_fire_alarm"));
});

test("skipped sections are left out, the rest keep their order", () => {
  const all = sectionsFor(list, [], []).map((s) => s.id);
  assert.equal(all.length, list.sections.length);
  const some = sectionsFor(list, [], ["kitchen", "valley"]).map((s) => s.id);
  assert.deepEqual(some, all.filter((s) => s !== "kitchen" && s !== "valley"));
});

test("progress counts a repeated item once it has a unit or is marked none", () => {
  const hvac = section("hvac");
  const unit = hvac.items.find((i) => i.id === "hvac_unit")!;
  assert.equal(itemDone(unit, []), false);
  assert.equal(itemDone(unit, [answer({ itemId: "hvac_unit", seq: 1 })]), true);
  assert.equal(itemDone(unit, [answer({ itemId: "hvac_unit", result: "na" })]), true);
  const p = sectionProgress(hvac, [], [answer({ itemId: "hvac_unit", seq: 1 }), answer({ itemId: "hvac_thermostats", result: "pass" })]);
  assert.deepEqual(p, { done: 2, total: 4 });
});

test("loose ends list what was marked for later", () => {
  const ends = looseEnds(list, [], [], [
    answer({ itemId: "hvac_unit", seq: 2, name: "RTU-2", later: ["serial", "last:Filter change", "nameplatePhoto", "made-up"] }),
    answer({ itemId: "docs_lease", result: "later" }),
  ]);
  assert.deepEqual(
    ends.map((e) => [e.subject, e.missing]),
    [
      ["Lease and landlord/tenant responsibility list collected", "Not checked yet"],
      ["HVAC unit: RTU-2", "Serial"],
      ["HVAC unit: RTU-2", "Filter change: when it was last done"],
    ],
  );
  assert.equal(looseEnds(list, [], ["hvac"], [answer({ itemId: "hvac_unit", seq: 1, later: ["serial"] })]).length, 0);
});

test("next due date and status", () => {
  const today = "2026-12-14";
  assert.equal(nextDue("2026-06-01", 365, today), "2027-06-01");
  assert.equal(nextDue("2026-11-30", 30, today), "2026-12-30");
  assert.equal(nextDue(null, 365, today), today);
  assert.equal(nextDue("never", 365, today), today);
  assert.equal(dueStatus(null, 365, today), "unknown");
  assert.equal(dueStatus("2025-01-01", 365, today), "overdue");
  assert.equal(dueStatus("2025-12-20", 365, today), "soon"); // due in 6 days
  assert.equal(dueStatus("2025-12-14", 365, today), "soon"); // due today
  assert.equal(dueStatus("2026-06-01", 365, today), "ok");
  assert.equal(dueStatus("2026-01-14", 365, today), "ok"); // due in 31 days
  assert.equal(dueStatus("2026-01-13", 365, today), "soon"); // due in 30 days
});
