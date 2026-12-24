import assert from "node:assert/strict";
import { test } from "node:test";
import { spendByMonth, whereItStands } from "./client-rules";

const job = { status: "open", approvalStatus: "not_required", vendorStatus: null, scheduledFor: null, pmTaskId: null } as const;

test("clients read where a job stands in plain words", () => {
  const say = (v: object) => whereItStands({ ...job, ...v }).label;
  assert.equal(say({}), "Received");
  assert.equal(say({ pmTaskId: "x" }), "Planned");
  assert.equal(say({ approvalStatus: "pending" }), "Waiting for approval");
  assert.equal(say({ approvalStatus: "rejected", status: "cancelled" }), "Not approved");
  assert.equal(say({ vendorStatus: "sent" }), "Sent to the vendor");
  assert.equal(say({ vendorStatus: "declined" }), "Received");
  assert.match(say({ vendorStatus: "accepted", scheduledFor: "2027-01-05T09:00" }), /^Scheduled for /);
  assert.equal(say({ vendorStatus: "completed", scheduledFor: "2027-01-05" }), "Work done, being checked");
  assert.equal(say({ status: "done", scheduledFor: "2027-01-05" }), "Finished");
});

test("spending is counted in the month the bill belongs to, across the new year", () => {
  const bill = (billedOn: string | null, billed: number | null, status = "done") => ({ billedOn, billed, status });
  const months = spendByMonth([bill("2026-12-31", 100.5), bill("2027-01-01", 40), bill("2027-01-02", 9, "cancelled"), bill(null, null)], "2027-01", 3);
  assert.deepEqual(months, [{ month: "2026-11", amount: 0 }, { month: "2026-12", amount: 100.5 }, { month: "2027-01", amount: 40 }]);
});
