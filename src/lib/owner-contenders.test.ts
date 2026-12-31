import assert from "node:assert/strict";
import test from "node:test";
import { initial, opportunity, type Lead, type MarketFacts } from "./owner-model";
import { projectRank } from "./owner-rank";
import { websiteQuestion, websiteVendors } from "./owner-contenders";

const day = "2026-12-31";
const market: MarketFacts = { web: "Social only", trade: "Trade", site: "Mobile", rating: 5, reviews: 80 };
const lead: Lead = { ...opportunity.parse({ id: "sample", name: "Sample", kind: "Prospect", cities: ["Mission"],
  service: "HVAC", market, phone: "956-555-0123", checked: day, reason: "Example" }), ...initial, revision: 1 };

test("rank only website prospects among vendors, with alphabetical ties and full Web score", () => {
  const better = { ...lead, id: "b", name: "Better", findings: { ...market, capture: "Confirmed gap" as const } };
  const tied = { ...lead, id: "a", name: "Another" };
  const facility = { ...lead, id: "f", market: { ...market, trade: "Not a trade" as const } };
  const buyer = { ...lead, id: "buyer", kind: "Bid" as const };
  assert.deepEqual(websiteVendors([lead, facility, buyer, better, tied], day).map(v => [v.lead.id, v.group, v.score]),
    [["b", "Ranked", 51], ["a", "Ranked", 36], ["sample", "Ranked", 36]]);
});

test("unverified sites and conflicts stay separate even with a strong ranking signal", () => {
  const rank = projectRank(lead, { id: lead.id, name: lead.name, city: "Mission", checked: day, keyword: "AC repair",
    domain: "example.org", local: [null, 3], organic: [null, 10], maps: [null, 12] });
  const group = (web: MarketFacts["web"], withRank = false) =>
    websiteVendors([{ ...lead, rank: withRank ? rank : undefined, findings: { ...market, web } }], day)[0]?.group;
  assert.equal(group("Unchecked"), "Verify first");
  assert.equal(group("No site found"), "Verify first");
  assert.equal(group("Social only", true), "Verify first");
  assert.equal(group("Website", true), "Ranked");
  assert.equal(group("Website"), "Other vendors");
  assert.equal(group("Confirmed no site"), "Ranked");
});

test("honor shared blocks, pending drafts, deadlines, call dates and closed leads", () => {
  const blocked = { ...lead, id: "block", phone: "+1 (956) 555-0123", blocked: true };
  assert.deepEqual(websiteVendors([blocked, lead], day), []);
  const review: Lead["review"] = { state: "Review", token: "sample", to: lead.phone, cc: [],
    at: day, sender: "", channel: "Text", subject: "", body: "Test" };
  for (const patch of [{ review }, { stage: "Pass" }, { stage: "Won" }, { deadline: "2026-12-25" },
    { phone: "" }, { next: "2027-01-01" }, { stage: "Contacted" }] as Partial<Lead>[])
    assert.deepEqual(websiteVendors([{ ...lead, ...patch }], day), []);
  assert.equal(websiteVendors([{ ...lead, stage: "Contacted", next: day }], day).length, 1);
});

test("a website correction changes eligibility and the question, without changing the original", () => {
  const before = JSON.stringify(lead);
  const [top] = websiteVendors([lead], day);
  const [verify] = websiteVendors([{ ...lead, findings: { ...market, web: "No site found" } }], day);
  assert.match(websiteQuestion(top), /equipment photo/);
  assert.match(websiteQuestion(verify), /Which website/);
  assert.equal(JSON.stringify(lead), before);
});

test("locksmiths get a trade-specific search and still need web evidence", () => {
  const trade = { ...lead, name: "Example Locksmith", market: undefined, service: "Mobile service" };
  assert.equal(projectRank(trade)?.keyword, "locksmith");
  assert.equal(websiteVendors([trade], day)[0]?.group, "Verify first");
});
