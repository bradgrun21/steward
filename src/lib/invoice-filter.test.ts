import assert from "node:assert/strict";
import { test } from "node:test";
import { filterInvoices, filterQuery, isFiltered, readFilter } from "./invoice-filter";

const rows = [
  { category: "HVAC", vendor: "Cool Air", date: "2026-11-03" },
  { category: "Landscaping", vendor: "Green Co", date: "2026-12-01" },
  { category: null, vendor: null, date: "2026-12-10" },
];

test("invoices filter by type, vendor and dates together", () => {
  assert.equal(filterInvoices(rows, readFilter({})).length, 3);
  assert.deepEqual(filterInvoices(rows, readFilter({ type: "HVAC" })), [rows[0]]);
  assert.deepEqual(filterInvoices(rows, readFilter({ vendor: "none" })), [rows[2]]);
  assert.deepEqual(filterInvoices(rows, readFilter({ from: "2026-12-01", to: "2026-12-05" })), [rows[1]]);
  assert.equal(filterInvoices(rows, readFilter({ type: "HVAC", vendor: "Green Co" })).length, 0);
});

test("a bad date is ignored and the query keeps only what is set", () => {
  assert.equal(isFiltered(readFilter({ from: "last week" })), false);
  assert.equal(filterQuery(readFilter({ vendor: "Green Co" }), { show: "all" }), "?show=all&vendor=Green+Co");
  assert.equal(filterQuery(readFilter({})), "");
});

test("invoices sort by invoice number in counting order, blanks last", () => {
  const list = [
    { category: null, vendor: "B", date: "2026-12-03", invoiceNumber: "INV-100", amount: 5 },
    { category: null, vendor: "A", date: "2026-12-02", invoiceNumber: null, amount: 50 },
    { category: null, vendor: null, date: "2026-12-01", invoiceNumber: "INV-9", amount: 20 },
  ];
  assert.deepEqual(filterInvoices(list, readFilter({ sort: "number" })).map((r) => r.invoiceNumber), ["INV-9", "INV-100", null]);
  assert.deepEqual(filterInvoices(list, readFilter({ sort: "amount" })).map((r) => r.amount), [50, 20, 5]);
  assert.deepEqual(filterInvoices(list, readFilter({ sort: "oldest" })).map((r) => r.date), ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.equal(isFiltered(readFilter({ sort: "number" })), false);
});
