import assert from "node:assert/strict";
import test from "node:test";
import { vendorVisits } from "./office-visits";

const mats: Parameters<typeof vendorVisits>[0][number] = {
  id: "mats", title: "Floor mat exchange", active: true, vendorId: "laundry",
  locationId: "lobby", assetId: null, nextDueDate: "2026-12-15", intervalValue: 2, intervalUnit: "week",
};
const order: Parameters<typeof vendorVisits>[1][number] = {
  id: "visit", title: mats.title, pmTaskId: mats.id, vendorId: null, locationId: null, assetId: null,
  status: "open", vendorStatus: null, approvalStatus: "approved", dueDate: "2026-12-29", scheduledFor: null,
};
const from = "2026-12-28", through = "2027-01-03";

test("a holiday week catches only the due round of a biweekly mat exchange", () => {
  const [visit] = vendorVisits([mats], [], from, through);
  assert.equal(visit.at, order.dueDate);
  assert.equal(visit.scheduled, false);
  assert.equal(visit.href, "/maintenance/mats");
  assert.deepEqual(vendorVisits([mats], [], "2027-01-04", "2027-01-10"), []);
  const visits = vendorVisits([mats], [], "2026-12-29", "2027-01-12");
  assert.deepEqual(visits.map(v => v.at), ["2026-12-29", "2027-01-12"]);
  assert.notEqual(visits[0].occurrence, visits[1].occurrence);
});

test("an undispatched order inherits its vendor and place, preserving the same occurrence", () => {
  const [planned] = vendorVisits([mats], [], from, through);
  const expected = { ...planned, href: "/work-orders/visit" };
  assert.deepEqual(vendorVisits([mats], [order], from, through), [expected]);
  assert.equal(expected.vendorId, "laundry");
  assert.equal(expected.locationId, "lobby");
});

test("a reschedule replaces the original date even outside the window or on another round", () => {
  const task = { ...mats, nextDueDate: "2026-12-29" };
  const moved = { ...order, dueDate: "2027-01-04", scheduledFor: "2027-01-12T07:05", vendorId: "new", locationId: "south" };
  assert.deepEqual(vendorVisits([task], [moved], from, through), []);
  const visits = vendorVisits([task], [moved], from, "2027-01-12");
  assert.equal(visits.length, 1);
  assert.equal(visits[0].scheduled, true);
  assert.equal(visits[0].at, moved.scheduledFor);
  assert.equal(visits[0].vendorId, "new");
  assert.equal(visits[0].locationId, "south");
});

test("standalone orders require a vendor and an explicit local date or appointment", () => {
  const job = { ...order, pmTaskId: null, vendorId: "vendor", assetId: "ac" };
  const visits = vendorVisits([], [
    job,
    { ...job, id: "last", scheduledFor: through + "T23:59" },
    { ...job, id: "first", scheduledFor: from },
    { ...job, id: "unknown", scheduledFor: from, vendorId: null },
    { ...job, id: "invalid", scheduledFor: through + "T24:00" },
  ], from, through);
  assert.deepEqual(visits.map(v => v.at), [from, through + "T23:59"]);
  assert.ok(visits.every(v => v.scheduled && v.assetId === "ac"));
});

test("terminal, declined and unapproved jobs cannot reappear as predicted rounds", () => {
  const cases: Partial<typeof order>[] = [
    { status: "done" }, { status: "cancelled" }, { vendorStatus: "declined" },
    { vendorStatus: "completed" }, { approvalStatus: "rejected" }, { approvalStatus: "pending" },
  ];
  for (const patch of cases) {
    const w = { ...order, scheduledFor: "2026-12-29", vendorId: "laundry", ...patch };
    const visits = vendorVisits([mats], [w], from, "2027-01-12");
    assert.deepEqual(visits.map(v => v.at), ["2027-01-12"]);
  }
  assert.deepEqual(vendorVisits([{ ...mats, active: false }, { ...mats, id: "no-vendor", vendorId: null }], [], from, through), []);
});

test("long-overdue tasks retain their cadence, and invalid intervals cannot loop", () => {
  const weekly = { ...mats, nextDueDate: "2001-01-01", intervalValue: 1 };
  assert.deepEqual(vendorVisits([weekly], [], from, through).map(v => v.at), [from]);
  const monthly = { ...mats, nextDueDate: "2027-01-31", intervalValue: 1, intervalUnit: "month" as const };
  const visits = vendorVisits([monthly], [], "2027-02-01", "2027-03-31");
  assert.deepEqual(visits.map(v => v.at), ["2027-02-28", "2027-03-28"]);
  assert.deepEqual(vendorVisits([{ ...mats, intervalValue: 0 }], [], from, through), []);
});
