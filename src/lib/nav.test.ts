import assert from "node:assert/strict";
import { test } from "node:test";
import { navFor, tabOf, quickActions, shortcuts } from "./nav";

const labels = (hidden: string[], siteAdmin = false) =>
  navFor({ hidden, siteAdmin }).map((t) => `${t.label}: ${t.screens.map((s) => s.label).join(", ")}`);

test("everyone with full access gets all sections", () => {
  assert.deepEqual(labels([]), [
    "Home: Home",
    "Work: Work orders, Calendar, Walkthroughs",
    "Locations: Locations, Equipment, Map, Thermostats",
    "Maintenance: Tasks & inspections, Cleaning",
    "Expenses: Invoices, Utilities",
    "Planning: Projects, Capital plan",
    "Vendors: Vendors",
  ]);
  assert.ok(labels([], true)[4].endsWith("Price book"));
});

test("a tab disappears when every screen in it is switched off", () => {
  const all = [
    "calendar",
    "walkthroughs",
    "map",
    "assets",
    "maintenance",
    "compliance",
    "vendors",
    "invoices",
    "capital",
    "utilities",
    "thermostats",
    "locations",
  ];
  assert.deepEqual(labels(all), ["Home: Home", "Work: Work orders"]);
  // Upkeep stays while either half of it is on
  assert.ok(labels(["maintenance"]).includes("Maintenance: Tasks & inspections, Cleaning"));
  assert.ok(!labels(["maintenance", "compliance", "calendar"]).some((l) => l.startsWith("Maintenance")));
});

test("a tab opens on the first screen the person can use", () => {
  const work = navFor({ hidden: ["work-orders"], siteAdmin: false }).find((t) => t.key === "work")!;
  assert.equal(work.href, "/calendar");
});

test("each address lights up the right tab", () => {
  const tabs = navFor({ hidden: [], siteAdmin: true });
  const at = (p: string) => tabOf(tabs, p)?.key ?? null;
  assert.equal(at("/dashboard"), "home");
  assert.equal(at("/work-orders/abc"), "work");
  assert.equal(at("/maintenance/new"), "upkeep");
  assert.equal(at("/compliance"), "upkeep");
  assert.equal(at("/capital"), "planning");
  assert.equal(at("/price-book/x"), "expenses");
  assert.equal(at("/messages"), null);
  assert.equal(at("/settings"), null);
});

test("shortcuts follow role and enabled screens", () => {
  const tabs = navFor({ hidden: ["assets", "capital"], siteAdmin: false });
  assert.deepEqual(
    quickActions(tabs, false).map((a) => a.href),
    ["/work-orders/new"],
  );
  assert.deepEqual(
    quickActions(tabs, true).map((a) => a.href),
    ["/work-orders/new", "/invoices/upload"],
  );
  assert.equal(tabOf(tabs, "/cleaning")?.key, "upkeep");
});

test("shortcuts respect individual screen access even when sibling screens remain", () => {
  const tabs = navFor({
    hidden: ["work-orders", "assets", "locations", "maintenance", "compliance", "invoices", "vendors"],
    siteAdmin: false,
  });
  assert.deepEqual(
    shortcuts(tabs).flatMap((g) => g.items.map((i) => i.href)),
    ["/dashboard", "/calendar"],
  );
  assert.ok(tabOf(tabs, "/cleaning"));
  assert.ok(tabOf(tabs, "/map"));
});
