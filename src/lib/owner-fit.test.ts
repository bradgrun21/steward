import assert from "node:assert/strict";
import test from "node:test";
import { assess, callStatus, facts } from "./owner-fit";
import { initial, opportunity, readFeed, tracking, type Lead, type MarketFacts } from "./owner-model";

const day = "2026-12-30";
const lead: Lead = {
  ...opportunity.parse({
    id: "demo", name: "Example", cities: ["Mission"], service: "Landscaping", kind: "Prospect",
    reason: "Local operator", phone: "956-555-0182", checked: day,
  }),
  ...initial, revision: 1,
};
const market: MarketFacts = { site: "Unknown", trade: "Trade", web: "Social only", rating: 4.9, reviews: 109 };

test("a buyer of landscaping is not automatically a vendor, even at a supplier portal", () => {
  for (const kind of ["Vendor intake", "Bid", "Subcontract"] as const) {
    const buyer = { ...lead, kind, segment: "Retail center" as const, portal: "https://example.org/vendor" };
    const fit = assess(buyer);
    assert.equal(fit.angle, "Facilities");
    assert.equal(fit.scores.Vendor.score, 0);
    assert.equal(facts(buyer).web, "Unchecked");
  }
});

test("old cards, manual leads, opportunities and public scans get comparable fit scores", () => {
  const permit = { ...lead, kind: "Permit" as const, phone: "", portal: "https://www.google.com/maps/" };
  assert.equal(facts(permit).web, "Unchecked");
  assert.equal(assess({ ...lead, name: "Demo HVAC" }).angle, "Vendor");
  assert.equal(assess({ ...lead, name: "Example clinic", reason: "No standalone website found" }).angle, "Website & leads");
  assert.equal(assess({ ...lead, service: "Unknown" }).angle, "Research first");
  const chain = assess({ ...lead, segment: "Clinic", name: "Example Dental", reason: "3 locations" });
  assert.equal(chain.angle, "Facilities");
  assert.ok(chain.scores.Facilities.score > assess({ ...lead, segment: "Clinic", name: "Example Dental" }).scores.Facilities.score);
});

test("fit is independent of timing and reacts to verified changes without losing research", () => {
  const trade = { ...lead, market, name: "Example Electric", service: "Electrical contractor" };
  assert.equal(assess(trade).angle, "Website & leads");
  const changed = { ...trade, ...tracking.parse({ ...initial, findings: { ...market, trade: "Commercial trade" } }) };
  assert.equal(assess(changed).angle, "Vendor");
  assert.equal(changed.market.trade, "Trade");
  const later = { ...trade, next: "2027-01-15" };
  assert.deepEqual(assess(later), assess(trade));
  assert.match(callStatus(later, day, false), /Follow up/);
  for (const l of [lead, trade, changed, later]) {
    for (const item of Object.values(assess(l).scores)) {
      assert.ok(item.score >= 0 && item.score <= 100);
      assert.ok(item.reasons.length);
    }
  }
});

test("neither recommended angles nor a new list bypass a hold or a shared-number block", () => {
  assert.equal(callStatus(lead, day, false), "");
  assert.equal(callStatus(lead, day, true), "Do not contact");
  for (const change of [{ blocked: true }, { phone: "" }, { deadline: "2026-12-01" },
    { stage: "Won" }, { stage: "Pass" }, { stage: "Contacted" }] as const)
    assert.ok(callStatus({ ...lead, ...change }, day, false));
  assert.equal(callStatus({ ...lead, stage: "Contacted", next: day }, day, false), "");
});

test("expanded call geography and optional review evidence are validated", () => {
  const feed = (patch: object) => readFeed(JSON.stringify([{ ...lead, cities: ["Brownsville", "Donna", "San Benito"], market, ...patch }]));
  assert.equal(feed({}).problem, false);
  for (const change of [{ rating: 6 }, { reviews: -1 }, { reviews: 2.5 }, { trade: "Yes" }])
    assert.equal(feed({ market: { ...market, ...change } }).problem, true);
});
