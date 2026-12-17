import assert from "node:assert/strict";
import { test } from "node:test";
import { likelyDuplicate, ruleTriage, tradeOf, urgentWord } from "./triage-rules";
import { coveredByWarranty, duplicateBill, highPrice, overLimit, type Bill } from "./watchdog-rules";

const trades = ["HVAC", "Plumbing", "Electrical", "Grounds", "Other"];
const now = new Date("2026-12-17T12:00:00Z");
const job = (o: Partial<{ id: string; number: number; title: string; description: string | null; locationId: string | null; createdAt: Date }>) => ({
  id: "j1", number: 7, title: "Toilet leaking in the women's restroom", description: null, locationId: null, createdAt: new Date("2026-12-15T12:00:00Z"), ...o,
});

test("trade comes from the words used", () => {
  assert.equal(tradeOf("The AC is not cooling in room 4", trades), "HVAC");
  assert.equal(tradeOf("toilet clogged and leaking", trades), "Plumbing");
  assert.equal(tradeOf("weeds by the front sign", trades), "Grounds");
  assert.equal(tradeOf("the door squeaks", trades), null);
  assert.equal(tradeOf("weeds by the sign", ["HVAC"]), null);
});

test("urgent words are caught, ordinary ones are not", () => {
  assert.equal(urgentWord("water is pouring through the ceiling"), "pouring");
  assert.equal(urgentWord("smells like gas near the kitchen"), "smells like gas");
  assert.equal(urgentWord("light bulb out in the hall"), null);
});

test("a repeat of an open request is flagged, a different place is not", () => {
  assert.equal(likelyDuplicate("women's restroom toilet is leaking again", null, [job({})], now)?.id, "j1");
  assert.equal(likelyDuplicate("women's restroom toilet is leaking", "a", [job({ locationId: "b" })], now), null);
  assert.equal(likelyDuplicate("women's restroom toilet is leaking", null, [job({ createdAt: new Date("2026-11-01T12:00:00Z") })], now), null);
  assert.equal(likelyDuplicate("projector won't turn on", null, [job({})], now), null);
});

test("a small grounds job is offered to the regular visit; urgent ones are not", () => {
  const tasks = [{ id: "t1", title: "Monthly landscaping", trade: "Grounds", locationId: null }];
  const t = ruleTriage({ text: "weeds growing by the front sign", locationId: null, trades, tasks, openJobs: [], now });
  assert.equal(t.trade, "Grounds");
  assert.equal(t.taskId, "t1");
  assert.equal(t.priority, null);
  const u = ruleTriage({ text: "sprinkler pipe burst, flooding the grass", locationId: null, trades, tasks, openJobs: [], now });
  assert.equal(u.priority, "urgent");
  assert.equal(u.taskId, null);
  const h = ruleTriage({ text: "AC not cooling", locationId: null, trades, tasks: [{ id: "t2", title: "Filter change", trade: "HVAC", locationId: null }], openJobs: [], now });
  assert.equal(h.taskId, null);
});

const bill = (o: Partial<Bill>): Bill => ({ id: "a", number: 1, vendorId: "v", cents: 38500, invoiceNumber: null, invoiceDate: "2026-12-01", nte: null, ...o });

test("duplicate bills: same number, or same amount within a week", () => {
  assert.equal(duplicateBill(bill({ invoiceNumber: "INV-0042" }), [bill({ id: "b", number: 2, invoiceNumber: "inv 42" })])?.other.id, "b");
  assert.equal(duplicateBill(bill({}), [bill({ id: "b", number: 2, invoiceDate: "2026-12-05" })])?.other.id, "b");
  assert.equal(duplicateBill(bill({}), [bill({ id: "b", invoiceDate: "2026-12-20" })]), null);
  assert.equal(duplicateBill(bill({ invoiceNumber: "1" }), [bill({ id: "b", invoiceNumber: "2" })]), null);
  assert.equal(duplicateBill(bill({}), [bill({ id: "b", vendorId: "other" })]), null);
  assert.equal(duplicateBill(bill({ vendorId: null }), [bill({ id: "b", vendorId: null })]), null);
});

test("over the limit, high price, warranty", () => {
  assert.equal(overLimit(bill({ nte: 500 })), null);
  assert.match(overLimit(bill({ nte: 300 }))!, /\$85\.00 over/);
  assert.equal(highPrice(38500, [300, 320, 350]), null);
  assert.match(highPrice(90000, [300, 320, 350])!.why, /181% more/);
  assert.equal(highPrice(90000, [300]), null);
  assert.equal(highPrice(15000, [60, 70]), null); // more than half again, but under $100 more
  assert.match(coveredByWarranty("2026-12-01", [{ name: "RTU-1", warrantyExpires: "2027-06-01" }])!, /RTU-1/);
  assert.equal(coveredByWarranty("2026-12-01", [{ name: "RTU-1", warrantyExpires: "2025-06-01" }]), null);
});
