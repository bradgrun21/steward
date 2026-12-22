import assert from "node:assert/strict";
import { test } from "node:test";
import { backTarget, emptyTrail, parentPage, visit } from "./workspace-history";

const scope = "org:user";
const walk = (...urls: string[]) => urls.reduce((trail, url) => visit(trail, scope, url), emptyTrail);
const back = (...urls: string[]) => backTarget(walk(...urls));

test("Back retraces linked records to the exact list, without replaying filter clicks", () => {
  const urls = ["/dashboard", "/work-orders", "/work-orders?view=active", "/work-orders?view=urgent", "/work-orders/7", "/assets/ac-1"];
  assert.equal(back(...urls), "/work-orders/7");
  assert.equal(back(...urls, "/work-orders/7"), "/work-orders?view=urgent");
  assert.equal(back(...urls, "/work-orders/7", "/work-orders?view=urgent"), "/dashboard");
  assert.equal(back("/assets?view=building&q=AC", "/assets/unit"), "/assets?view=building&q=AC");
  const filtered = "/invoices?show=all&vendor=AC&sort=oldest";
  assert.equal(back("/dashboard", "/invoices", filtered, "/work-orders/7"), filtered);
  assert.equal(back("/dashboard", "/invoices", filtered, "/work-orders/7", filtered), "/dashboard");
  assert.equal(back("/messages", "/messages/scheduled"), "/messages");
});

test("Back from an inventory map or editor retains the item, storage filters and original screen", () => {
  const list = "/inventory?storage=closet&at=room";
  const item = list + "&item=batteries";
  const edit = list + "&mode=edit&item=batteries&section=stock";
  assert.equal(back(list, item, edit), item);
  assert.equal(back(list, item, edit, item), list);
  assert.equal(back(list, item, "/map?type=storage&place=closet"), item);
  assert.equal(back("/dashboard", "/inventory/walk"), "/dashboard");
  assert.equal(back(list, "/inventory/walk?storage=closet"), list);
  assert.equal(back("/inventory", "/inventory?mode=teach", "/inventory?item=new-item"), "/inventory");
  assert.equal(back(edit), item);
  assert.equal(back(item), list);
});

test("deep links reach a parent and then Today without bouncing back into the child", () => {
  for (const start of ["/work-orders/1", "/locations/room/add", "/settings/team/alex", "/assets/a/edit", "/walkthroughs/34/report",
    "/invoices/upload", "/inventory/walk?storage=shelf", "/inventory?item=a&mode=edit", "/messages/scheduled", "/maintenance/filter",
    "/map?type=storage&place=p", "/inventory/storage", "/vendors/new", "/upkeep/binder", "/calendar", "/clients", "/brief"]) {
    let state = walk(start);
    for (let i = 0; i < 5 && state.pages.at(-1) !== "/dashboard"; i++) state = visit(state, scope, backTarget(state));
    assert.deepEqual(state.pages, ["/dashboard"], start);
  }
  assert.equal(parentPage("/assets/a/edit"), "/assets/a");
  assert.equal(parentPage("/walkthroughs/w/report"), "/walkthroughs/w");
  assert.equal(parentPage("/settings/team/alex"), "/settings");
  assert.equal(back("/work-orders", "/work-orders/new", "/work-orders/2"), "/work-orders");
});

test("Back cannot follow a different user, organization, or external link", () => {
  for (const other of ["org:other", "other:user"]) {
    const switched = visit(walk("/settings", "/invoices"), other, "/assets/a");
    assert.equal(backTarget(switched), "/assets");
  }
  for (const bad of ["//offsite.example", "https://offsite.example", "/\\offsite.example"]) {
    assert.equal(back(bad, "/calendar"), "/dashboard");
  }
  assert.equal(back("/invoices", "/dashboard", "/settings"), "/dashboard");
});
