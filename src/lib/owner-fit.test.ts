import assert from "node:assert/strict";
import test from "node:test";
import { assess, batchPitch, callStatus, facts, clientTypes } from "./owner-fit";
import { callScript } from "./owner-script";
import { initial, opportunity, readFeed, readMarketForm, tracking, type Lead, type MarketFacts } from "./owner-model";

import { projectRank, type RankResult } from "./owner-rank";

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
  const inferred = assess({ ...lead, name: "Example clinic", reason: "No standalone website found" });
  assert.equal(inferred.verifyWebsite, true);
  assert.notEqual(inferred.angle, "Website & leads");
  assert.equal(assess({ ...lead, service: "Unknown" }).angle, "Research first");
  const chain = assess({ ...lead, segment: "Clinic", name: "Example Dental", reason: "3 locations" });
  assert.equal(chain.angle, "Facilities");
  assert.ok(chain.scores.Facilities.score > assess({ ...lead, segment: "Clinic", name: "Example Dental" }).scores.Facilities.score);
});

test("a missing directory link is provisional, even for a popular clinic", () => {
  const site: MarketFacts = { site: "Single site", trade: "Not a trade", web: "No site found", rating: 5, reviews: 250 };
  const clinic: Lead = { ...lead, name: "Sample Dental", segment: "Clinic", service: "Dental clinic", market: site,
    callBatch: day, draft: "Old website pitch" };
  const result = assess(clinic);
  assert.equal(result.scores["Website & leads"].score, 16);
  assert.equal(result.webFactors[0].points, 0);
  assert.deepEqual(result.clientTypes, ["Facilities management"]);
  assert.equal(result.scores.Facilities.score, 83);
  assert.equal(result.angle, "Facilities");
  assert.equal(result.verifyWebsite, true);
  assert.equal(batchPitch(clinic), "");
  assert.doesNotMatch(callScript(clinic).flat().join(" "), /Old website pitch/);
  for (const web of ["Website", "Unchecked"] as const) {
    const updated = assess({ ...clinic, findings: { ...site, web } });
    assert.equal(updated.scores["Website & leads"].score, 16);
    assert.equal(updated.verifyWebsite, false);
  }
  const confirmed = assess({ ...clinic, ...tracking.parse({ ...initial, findings: { ...site, web: "Confirmed no site" } }) });
  assert.equal(confirmed.scores["Website & leads"].score, 41);
  assert.deepEqual(confirmed.clientTypes, ["Facilities management", "Website package"]);
  assert.equal(confirmed.angle, "Facilities");
  assert.equal(confirmed.verifyWebsite, false);
  assert.deepEqual(result.scores.Facilities, confirmed.scores.Facilities);
  assert.deepEqual(result.scores.Vendor, confirmed.scores.Vendor);
  assert.equal(clinic.market?.web, "No site found");
});

test("fit is independent of timing and reacts to verified changes without losing research", () => {
  const trade = { ...lead, market, name: "Example Electric", service: "Electrical contractor" };
  assert.deepEqual(assess(trade).clientTypes, ["Vendor back office", "Website package"]);
  assert.equal(assess(trade).scores["Website & leads"].score, 36);
  const changed = { ...trade, ...tracking.parse({ ...initial, findings: { ...market, trade: "Commercial trade" } }) };
  assert.equal(assess(changed).angle, "Vendor");
  assert.ok(assess(changed).scores.Vendor.score > assess(trade).scores.Vendor.score);
  assert.deepEqual(assess(changed).scores["Website & leads"], assess(trade).scores["Website & leads"]);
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

const top: RankResult = { status: "found", position: 1, checked: day };
const outside = (depth: number): RankResult => ({ status: "outside", depth, checked: day });
const ranking = { ...projectRank(lead)!, domain: "example.org", maps: top, local: top, organic: top };
const webScore = (l: Lead) => assess(l).scores["Website & leads"].score;

test("all seven Web factors have fixed caps and can reach 100 together", () => {
  const full: Lead = { ...lead, market: { ...market, web: "Broken website", reviews: 150,
    capture: "Confirmed gap", booking: "Confirmed gap", access: "Direct access" },
    rank: { ...ranking, maps: outside(12), local: outside(3), organic: outside(10) } };
  const scored = assess(full);
  assert.deepEqual(scored.webFactors.map(f => f.max), [25,15,15,15,15,10,5]);
  assert.deepEqual(scored.webFactors.map(f => f.points), [25,15,15,15,15,10,5]);
  assert.equal(webScore(full), 100);
  assert.equal(scored.angle, "Website & leads");
  const baseline = assess({ ...lead, market: { ...market, reviews: 150 } });
  assert.deepEqual(scored.scores.Facilities, baseline.scores.Facilities);
  assert.deepEqual(scored.scores.Vendor, baseline.scores.Vendor);
  for (const [level, values] of [["Unknown", [0,0]], ["Handled", [0,0]], ["Partial gap", [8,5]], ["Confirmed gap", [15,10]]] as const) {
    const checked = assess({ ...lead, market: { ...market, capture: level, booking: level } });
    assert.deepEqual(checked.webFactors.slice(4,6).map(f => f.points), values);
    assert.equal(checked.webFactors[4].unknown, level === "Unknown");
  }
});

test("only measured ranking gaps add points, and poor visibility never invents a missed call", () => {
  const strong = { ...lead, rank: ranking };
  assert.equal(webScore(strong), 1);
  assert.equal(webScore({ ...strong, rank: { ...ranking, maps: outside(8) } }), 11);
  assert.equal(webScore({ ...strong, rank: { ...ranking, local: outside(3) } }), 6);
  assert.equal(webScore({ ...strong, rank: { ...ranking, organic: outside(10) } }), 11);
  const weak = assess({ ...strong, rank: { ...ranking, maps: outside(12), organic: outside(10), local: outside(3) } });
  assert.deepEqual(weak.webFactors.map(f => f.points), [0,15,15,0,0,0,1]);
  assert.equal(webScore({ ...strong, rank: { ...ranking, organic: outside(10), domain: undefined } }), 1);
  for (const status of ["pending", "unverified", "unavailable", "no-local"] as const) {
    const unmeasured = { ...strong, rank: { ...ranking, maps: { status }, local: { status }, organic: { status } } };
    assert.equal(webScore(unmeasured), 1);
    assert.deepEqual(assess(unmeasured).webFactors.slice(1,3).map(f => f.unknown), [true,true]);
  }
  for (const key of ["maps","local","organic"] as const) {
    const depth = key === "maps" ? 12 : key === "local" ? 3 : 10;
    let last = 0;
    for (let i = 1; i <= depth; i++) {
      const n = webScore({ ...lead, rank: { ...ranking, [key]: { ...top, position: i } } });
      assert.ok(n >= last);
      last = n;
    }
    assert.ok(webScore({ ...lead, rank: { ...ranking, [key]: outside(depth) } }) > last);
  }
});

test("product filters overlap without treating customers asking for work as trades", () => {
  assert.deepEqual(clientTypes, ["Facilities management", "Vendor back office", "Website package"]);
  assert.deepEqual(assess({ ...lead, market }).clientTypes, ["Vendor back office","Website package"]);
  for (const kind of ["Vendor intake","Subcontract","Bid"] as const) {
    assert.deepEqual(assess({ ...lead, kind, market }).clientTypes, ["Facilities management"]);
  }
  const local = { ...lead, market: { ...market, trade: "Not a trade", site: "Single site", web: "Website" } } as Lead;
  const weak = { ...ranking, organic: outside(10) };
  assert.deepEqual(assess(local).clientTypes, ["Facilities management"]);
  assert.deepEqual(assess({ ...local, rank: weak }).clientTypes, ["Facilities management","Website package"]);
  assert.deepEqual(assess({ ...local, segment: "Property management", rank: weak }).clientTypes, ["Facilities management"]);
  assert.deepEqual(assess({ ...lead, name: "Example Electrician" }).clientTypes, ["Vendor back office"]);
  assert.deepEqual(assess({ ...lead, market, rank: ranking }).clientTypes, ["Vendor back office"]);
  assert.equal(assess({ ...lead, market, rank: ranking }).verifyWebsite, true);
  assert.equal(batchPitch({ ...lead, market, rank: ranking, callBatch: day, draft: "Stale website pitch" }), "");
});

test("decision-maker access uses the best supported contact route and honors manual corrections", () => {
  const decision = { person: "Sample Owner", role: "Owner", direct: lead.phone, office: "", email: "", officeEmail: "",
    best: "Ask for owner", note: "", checked: day, sources: ["https://example.org"] };
  const contactPoints = (l: Lead) => assess(l).webFactors[6].points;
  assert.equal(contactPoints({ ...lead, phone: "" }), 0);
  assert.equal(contactPoints(lead), 1);
  assert.equal(contactPoints({ ...lead, person: "Sample Person" }), 3);
  assert.equal(contactPoints({ ...lead, decision }), 5);
  assert.equal(contactPoints({ ...lead, person: "Different Owner", decision }), 3);
  assert.equal(contactPoints({ ...lead, decision, blocked: true }), 0);
  assert.equal(contactPoints({ ...lead, decision, findings: { ...market, access: "Unknown" } }), 0);
  assert.equal(contactPoints({ ...lead, decision, researched: { person: "", phone: lead.phone, email: "",
    contact: "Office", source: "", verifiedOn: "" } }), 1);
});

test("client scoring evidence survives form saves, resets and imports without upgrading unknowns", () => {
  const fields = { site: "Unknown", web: "Social only", trade: "Trade", rating: "4.9", reviews: "109" };
  const values = { capture: "Partial gap", booking: "Confirmed gap", access: "Direct access" };
  const parsed = readMarketForm({ ...fields, ...values });
  assert.ok(parsed.success);
  const stored = tracking.parse({ ...initial, findings: parsed.data });
  assert.equal(webScore({ ...lead, ...stored }), 58);
  assert.deepEqual(readMarketForm(fields, parsed.data).data, parsed.data);
  const reset = readMarketForm({ ...fields, capture: "Unknown", booking: "Unknown", access: "Automatic" }, stored.findings);
  assert.ok(reset.success);
  assert.deepEqual(JSON.parse(JSON.stringify(reset.data)), market);
  for (const key of Object.keys(values)) {
    assert.equal(readMarketForm({ ...fields, [key]: "invented" }).success, false);
    assert.equal(readFeed(JSON.stringify([{ ...lead, market: { ...market, [key]: "invented" } }])).problem, true);
  }
  const feed = readFeed(JSON.stringify([{ ...lead, market: parsed.data }]));
  assert.equal(assess(feed.cards[0]).scores["Website & leads"].score, 58);
});
