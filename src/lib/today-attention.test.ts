import assert from "node:assert/strict";
import { test } from "node:test";
import { todayAttention } from "./today-attention";

test("priority jobs lead, retaining any decision or follow-up without duplicates", () => {
  const items = todayAttention(
    [
      { wo: { id: "a", number: 7, title: "Cold room", status: "open", priority: "urgent" }, location: "Main › Kitchen" },
      { wo: { id: "b", number: 8, title: "Door", status: "in_progress", priority: "high" }, location: null },
    ],
    [
      { key: "stuck", items: [{ href: "/work-orders/d", text: "#10 Office: leak: 2 days overdue" }] },
      { key: "today", items: [{ href: "/work-orders/e", text: "#11 Lights: due today" }] },
      { key: "waiting", items: [
        { href: "/work-orders/a", text: "#7 Cold room: needs your approval" },
        { href: "/work-orders/c", text: "#9 Sink: needs your approval" },
        { href: "/work-orders/c", text: "#9 Sink: the vendor says it's finished, check and close" },
        { href: "/work-orders/f", text: "#12 Boiler: the vendor says it's finished, check and close" },
      ] },
    ],
    0,
  );
  assert.deepEqual(items.map((i) => i.kind), ["urgent", "urgent", "approval", "review", "stuck"]);
  assert.equal(items[0].detail, "Urgent · Needs approval · Main › Kitchen");
  assert.equal(items[1].detail, "High · In progress");
  assert.equal(items[4].title, "#10 Office: leak");
  assert.equal(items[4].detail, "2 days overdue");
});

test("uses the actionable suggestion count and preserves invoice and message destinations", () => {
  const waiting = { key: "waiting" as const, items: [
    { href: "/needs-you", text: "3 things Steward noticed, waiting for a yes or no" },
    { href: "/invoices/upload", text: "1 uploaded invoice to go through" },
    { href: "/messages", text: "2 unread texts" },
  ] };
  const items = todayAttention([], [waiting], 1);
  assert.deepEqual(items.map((i) => i.title), ["1 Steward suggestion", "1 uploaded invoice", "2 unread texts"]);
  assert.deepEqual(todayAttention([], [waiting], 0).map((i) => i.href), ["/invoices/upload", "/messages"]);
  assert.deepEqual(todayAttention([], [], 0), []);
});
