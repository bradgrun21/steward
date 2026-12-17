import assert from "node:assert/strict";
import { test } from "node:test";
import { navFor, tabOf } from "./nav";

const labels = (hidden: string[], siteAdmin = false) => navFor({ hidden, siteAdmin }).map((t) => `${t.label}: ${t.screens.map((s) => s.label).join(", ")}`);

test("everyone with full access gets five tabs", () => {
  assert.deepEqual(labels([]), [
    "Home: Home",
    "Work: Work orders, Calendar, Cleaning, Walkthroughs",
    "Recurring: Recurring work",
    "Buildings: Locations, Assets, Map, Thermostats, Utilities, Projects, Capital plan",
    "Vendors: Vendors, Invoices",
  ]);
  assert.ok(labels([], true)[4].endsWith("Price book"));
});

test("a tab disappears when every screen in it is switched off", () => {
  const all = ["calendar", "walkthroughs", "map", "assets", "maintenance", "compliance", "vendors", "invoices", "capital", "utilities", "thermostats", "locations"];
  assert.deepEqual(labels(all), ["Home: Home", "Work: Work orders"]);
  // Upkeep stays while either half of it is on
  assert.ok(labels(["maintenance"]).includes("Recurring: Recurring work"));
  assert.ok(!labels(["maintenance", "compliance"]).some((l) => l.startsWith("Recurring")));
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
  assert.equal(at("/capital"), "buildings");
  assert.equal(at("/price-book/x"), "vendors");
  assert.equal(at("/messages"), null);
  assert.equal(at("/settings"), null);
});
