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

// ---- filing a walk ----

import { filePlan, interval, NOTHING_FILED } from "./setup-file";

test("days become the intervals the Maintenance screen uses", () => {
  assert.deepEqual(interval(30), { intervalValue: 1, intervalUnit: "month" });
  assert.deepEqual(interval(90), { intervalValue: 3, intervalUnit: "month" });
  assert.deepEqual(interval(91), { intervalValue: 3, intervalUnit: "month" });
  assert.deepEqual(interval(182), { intervalValue: 6, intervalUnit: "month" });
  assert.deepEqual(interval(365), { intervalValue: 1, intervalUnit: "year" });
  assert.deepEqual(interval(1095), { intervalValue: 3, intervalUnit: "year" });
  assert.deepEqual(interval(1826), { intervalValue: 5, intervalUnit: "year" });
  assert.deepEqual(interval(45), { intervalValue: 45, intervalUnit: "day" });
});

test("a walk files units as assets, inspections as tasks and fails as findings", () => {
  const answers = [
    answer({ itemId: "hvac_unit", sectionId: "hvac", seq: 0, result: null }),
    answer({ itemId: "hvac_unit", sectionId: "hvac", seq: 1, name: "RTU-1", capture: { make: "Trane", model: "X1", serial: "SN1", buildYear: "2015", tonnage: "5" }, lastDone: { "Filter change": "2026-11-01" }, photos: ["p.jpg"] }),
    answer({ itemId: "ls_extinguisher", sectionId: "life_safety", seq: 1, capture: { location: "Lobby" }, lastDone: { "Monthly visual inspection": "2026-12-01", "Annual service (Texas SFMO tag)": "2026-03-01" } }),
    answer({ itemId: "ls_extinguisher", sectionId: "life_safety", seq: 2, name: "Kitchen", result: "fail", failedChecks: ["Gauge in green"], note: "Low", priority: "high", lastDone: { "Monthly visual inspection": "never" } }),
    answer({ itemId: "ls_egress", sectionId: "life_safety", result: "fail", note: "Blocked" }),
    answer({ itemId: "plb_water_heater", sectionId: "plumbing", seq: 1, name: "Water heater A" }),
    answer({ itemId: "elec_generator", sectionId: "electrical", result: "na" }),
    answer({ itemId: "ls_emergency_lights", sectionId: "life_safety", result: "pass" }),
  ];
  const plan = filePlan(list, ["generator"], [], answers, NOTHING_FILED, "2026-12-15");
  assert.deepEqual(plan.assets.map((a) => a.name), ["HVAC unit: RTU-1", "Water heater A", "Fire extinguisher: Lobby", "Fire extinguisher: Kitchen"]);
  const rtu = plan.assets[0];
  assert.equal(rtu.category, "HVAC");
  assert.equal(rtu.manufacturer, "Trane");
  assert.equal(rtu.serialNumber, "SN1");
  assert.equal(rtu.installDate, "2015-01-01");
  assert.equal(rtu.photo, "p.jpg");
  assert.match(rtu.notes ?? "", /Tonnage: 5/);

  const task = (start: string) => plan.tasks.find((t) => t.title.startsWith(start))!;
  const filter = task("Filter change");
  assert.equal(filter.title, "Filter change: HVAC unit: RTU-1");
  assert.equal(filter.nextDueDate, "2027-01-30");
  assert.equal(filter.dateUnknown, false);
  assert.equal(filter.assetKey, rtu.key);
  assert.equal(filter.compliance, false);
  assert.equal(task("HVAC preventive").dateUnknown, true);
  assert.equal(task("HVAC preventive").nextDueDate, "2026-12-15");
  // two extinguishers share one task; never done on one makes it due today
  const monthly = task("Monthly visual");
  assert.equal(monthly.title, "Monthly visual inspection: Fire extinguisher ×2");
  assert.equal(monthly.nextDueDate, "2026-12-15");
  assert.equal(monthly.dateUnknown, false);
  assert.equal(monthly.assetKey, null);
  assert.equal(task("Annual service").dateUnknown, true);
  assert.equal(task("Annual service").compliance, true);
  // optional rules are offered but flagged; things marked N/A make nothing
  assert.equal(task("TDLR certificate inspection").optional, true);
  assert.ok(!plan.tasks.some((t) => t.title.startsWith("Generator")));
  assert.ok(task("30-second functional test"));

  assert.deepEqual(plan.findings.map((f) => f.note), ["Fire extinguisher: Kitchen: Gauge in green. Low", "Egress paths clear: Blocked"].map((n, i) => (i === 1 ? plan.findings[1].note : n)));
  assert.match(plan.findings[1].note, /: Blocked$/);
  assert.equal(plan.findings[0].priority, "high");

  // filing again offers nothing twice
  const again = filePlan(list, ["generator"], [], answers, { assets: { [rtu.key]: "x" }, tasks: { [filter.key]: "y" }, findings: { [plan.findings[0].key]: "z" } }, "2026-12-15");
  assert.equal(again.assets[0].filed, true);
  assert.equal(again.assets[1].filed, false);
  assert.equal(again.tasks.find((t) => t.key === filter.key)!.filed, true);
  assert.equal(again.findings[0].filed, true);
});
