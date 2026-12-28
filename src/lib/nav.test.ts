import assert from "node:assert/strict";
import { test } from "node:test";
import { eventsEnabled } from "./events-switch";
import { navFor, onScreen, tabOf, quickActions, shortcuts, mobileShortcuts, moreTools } from "./nav";

const upkeep = eventsEnabled ? "Maintenance: Tasks & inspections, Cleaning" : "Maintenance: Tasks & inspections";
const labels = (hidden: string[], siteAdmin = false) =>
  navFor({ hidden, siteAdmin }).map((t) => `${t.label}: ${t.screens.map((s) => s.label).join(", ")}`);

test("everyone with full access gets all sections", () => {
  assert.deepEqual(labels([]), [
    "Home: Home",
    eventsEnabled ? "Work: Work orders, Calendar, Events, Walkthroughs" : "Work: Work orders, Calendar, Walkthroughs",
    "Locations: Locations, Equipment, Map, Thermostats",
    upkeep,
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
  assert.ok(labels(["maintenance"]).includes(upkeep));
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
    ["/work-orders/new", "/walkthroughs"],
  );
  assert.deepEqual(
    quickActions(tabs, true).map((a) => a.href),
    ["/work-orders/new", "/walkthroughs", "/invoices/upload"],
  );
  assert.equal(tabOf(tabs, "/cleaning")?.key, eventsEnabled ? "upkeep" : undefined);
});

test("shortcuts respect individual screen access even when sibling screens remain", () => {
  const tabs = navFor({
    hidden: ["work-orders", "assets", "locations", "maintenance", "compliance", "invoices", "vendors"],
    siteAdmin: false,
  });
  assert.deepEqual(
    shortcuts(tabs).flatMap((g) => g.items.map((i) => i.href)),
    eventsEnabled ? ["/dashboard", "/calendar", "/events"] : ["/dashboard", "/calendar"],
  );
  assert.equal(!!tabOf(tabs, "/cleaning"), eventsEnabled);
  assert.ok(tabOf(tabs, "/map"));
});

test("the Events pause applies to staff, administrators and More without hiding the work calendar", () => {
  for (const siteAdmin of [false, true]) {
    const tabs = navFor({ hidden: [], siteAdmin });
    const tools = moreTools(tabs, siteAdmin, []);
    for (const path of ["/events", "/events/asana", "/cleaning/review"]) {
      assert.equal(!!tabOf(tabs, path), eventsEnabled);
    }
    for (const term of ["events", "cleaning"]) {
      assert.equal(tools.search(term).length > 0, eventsEnabled);
    }
    for (const path of ["/calendar", "/work-orders", "/maintenance", "/compliance", "/vendors"]) {
      assert.ok(tabOf(tabs, path), path);
    }
  }
});

test("authorized inventory users can find both pages and add an item directly", () => {
  const tabs = navFor({ hidden: [], siteAdmin: false, inventory: true });
  const screens = tabs.flatMap((t) => t.screens);
  const current = (path: string) => screens.filter((s) => onScreen(path, s)).map((s) => s.label);
  assert.deepEqual(current("/inventory"), ["Inventory"]);
  assert.deepEqual(current("/inventory/storage"), ["Storage locations"]);
  assert.deepEqual(current("/inventory/walk"), ["Inventory"]);
  const pinned = shortcuts(tabs).flatMap((g) => g.items);
  assert.deepEqual(pinned.filter((s) => onScreen("/inventory", s)).map((s) => s.label), ["Inventory"]);
  assert.ok(!pinned.some((s) => onScreen("/inventory/storage", s)));
  assert.ok(quickActions(tabs, false).some((a) => a.href === "/inventory?mode=teach"));
});

test("inventory shortcuts stay hidden without verified access, including for site administrators", () => {
  for (const access of [
    { hidden: [], siteAdmin: true },
    { hidden: [], siteAdmin: false, inventory: false },
    { hidden: ["assets"], siteAdmin: true, inventory: true },
    { hidden: ["locations"], siteAdmin: false, inventory: true },
  ]) {
    const tabs = navFor(access);
    assert.equal(tabOf(tabs, "/inventory"), null);
    assert.equal(tabOf(tabs, "/inventory/storage"), null);
    assert.ok(!quickActions(tabs, true).some((a) => a.href.startsWith("/inventory")));
    assert.ok(!shortcuts(tabs).some((g) => g.items.some((s) => s.href.startsWith("/inventory"))));
  }
});

test("mobile keeps Inventory one tap away and falls back to upkeep without access", () => {
  const dock = (inventory: boolean, hidden: string[] = []) =>
    mobileShortcuts(navFor({ inventory, hidden, siteAdmin: false })).map(s => s.href);
  assert.deepEqual(dock(true), ["/dashboard", "/work-orders", "/inventory"]);
  assert.deepEqual(dock(false), ["/dashboard", "/work-orders", "/upkeep"]);
  assert.deepEqual(dock(true, ["assets", "work-orders"]), ["/dashboard", "/upkeep"]);
  const hidden = navFor({ inventory: true, hidden: ["locations", "walkthroughs"], siteAdmin: true });
  assert.ok(!quickActions(hidden, true).some(a => a.href.includes("walk")));
});

test("More offers direct shortcuts, groups other destinations once, and still searches every allowed page", () => {
  const tabs = navFor({ inventory: true, hidden: [], siteAdmin: true });
  const account = [{ href: "/settings", label: "Settings" }, { href: "/clients", label: "Clients" }];
  const tools = moreTools(tabs, true, account);
  assert.deepEqual(tools.featured.map(s => s.href), ["/projects", "/assets", "/inventory", "/inventory/storage"]);
  for (const compact of [true, false]) {
    const links = [...tools.featured, ...tools.groups(compact).flatMap(g => g.items)].map(s => s.href);
    assert.equal(new Set(links).size, links.length);
    for (const s of tools.additional(compact)) assert.ok(links.includes(s.href), s.href);
  }
  assert.deepEqual(tools.search(" closet ").map(s => s.href), ["/inventory/storage"]);
  assert.deepEqual(tools.search("today").map(s => s.href), ["/dashboard"]);
  assert.deepEqual(tools.search("PROJECT").map(s => s.href), ["/projects"]);
  assert.ok(tools.search("messages").some(s => s.href === "/messages"));
});

test("More cannot expose hidden screens via shortcuts, nested groups or search", () => {
  const tabs = navFor({ inventory: true, hidden: ["capital", "locations"], siteAdmin: false });
  const tools = moreTools(tabs, false, []);
  assert.deepEqual(tools.featured.map(s => s.href), ["/assets", "/calendar"]);
  for (const term of ["project", "inventory", "storage", "messages", "price book", "brief", "capital"]) {
    assert.deepEqual(tools.search(term), []);
  }
  assert.ok(tools.groups(true).every(g => g.items.length && g.items.every(item => tools.search("").includes(item))));
});
