import assert from "node:assert/strict";
import test from "node:test";
import { initial, opportunity, type Lead } from "./owner-model";
import { priority } from "./owner-priority";

const today = "2026-12-28";
const lead: Lead = {
  ...opportunity.parse({
    id: "test",
    name: "Example",
    kind: "Bid",
    service: "Cleaning",
    reason: "Example notice",
    cities: ["Mission"],
    checked: today,
    sources: [{ label: "Office", href: "https://example.org" }],
    phone: "956-555-0100",
    email: "office@example.org",
  }),
  ...initial,
  revision: 1,
  kind: "Prospect",
  segment: "Apartments",
  person: "Example Manager",
  verifiedOn: today,
};

function rate(changes: Partial<Lead> = {}) {
  return priority({ ...lead, ...changes }, today);
}

test("outreach priority is deterministic, explained and capped at 100", () => {
  const best = { ...lead, kind: "Bid" as const, deadline: today, next: today };
  const result = priority(Object.freeze(best), today);
  assert.deepEqual(priority(best, today), result);
  assert.equal(result.score, 100);
  for (const { score, reasons } of [result, rate(), rate({ deadline: "2026-12-27" }), rate({ next: "2027-01-02" })]) {
    assert.equal(
      reasons.reduce((sum, reason) => sum + Number.parseInt(reason, 10), 0),
      score,
    );
  }
});

test("explicit bid, repeat business fit and named contacts improve priority without assuming demand", () => {
  const prospect = rate();
  assert.ok(prospect.reasons.includes("+8 Unconfirmed prospect"));
  assert.ok(rate({ kind: "Bid" }).score > prospect.score);
  assert.ok(rate({ segment: "Venue" }).score > rate({ segment: "" }).score);
  assert.ok(rate({ segment: "Property management" }).score > rate({ segment: "Office" }).score);
  assert.ok(rate({ person: "", email: "" }).score < prospect.score);
  assert.ok(rate({ person: "", email: "" }).score > rate({ person: "", phone: "" }).score);
  const permit = rate({ kind: "Permit", email: "", phone: "", portal: "https://example.org/search" });
  assert.ok(permit.score < prospect.score);
  assert.doesNotMatch(permit.reasons.join(" "), /contact|web link/i);
});

test("fresh evidence and recent contact checks are separate, with no bonus for future or missing sources", () => {
  const older = rate({ verifiedOn: "2026-11-27" });
  assert.ok(rate().score > older.score);
  assert.ok(older.score > rate({ verifiedOn: "2026-05-01" }).score);
  assert.equal(rate({ verifiedOn: "2026-12-29" }).score, rate({ verifiedOn: "" }).score);
  assert.ok(rate({ checked: "2026-05-01" }).score < rate().score);
  assert.equal(rate({ sources: [] }).score, rate({ sources: [], verifiedOn: "" }).score);
});

test("an edited contact needs its own recorded source to receive verification credit", () => {
  const researched = {
    phone: lead.phone,
    email: lead.email,
    contact: "Manager",
    person: "Example Manager",
    source: "https://example.org/manager",
    verifiedOn: today,
  };
  assert.ok(rate({ sources: [], researched }).score > rate({ sources: [] }).score);
  assert.ok(rate({ researched: { ...researched, source: "" } }).score < rate().score);
});

test("dates prioritize due work, suppress expired bids, and preserve post-quote follow-ups", () => {
  const past = "2026-12-27";
  assert.ok(rate({ next: today }).score > rate().score);
  assert.ok(rate({ callOn: today }).score > rate().score);
  assert.equal(rate({ callOn: today, stage: "Contacted" }).score, rate().score);
  assert.ok(rate({ next: "2026-12-29" }).score < rate().score);
  assert.ok(rate({ deadline: "2027-01-04" }).score > rate({ deadline: "2027-01-05" }).score);
  assert.ok(rate({ target: "2027-01-01" }).score > rate({ target: past }).score);
  assert.equal(rate({ kind: "Bid", deadline: past, next: today }).score, 5);
  assert.ok(rate({ kind: "Bid", deadline: past, stage: "Quoted", next: today }).score > rate().score);
});

test("closed and blocked records never receive priority, even with overdue tasks", () => {
  for (const stage of ["Won", "Pass"] as const) assert.equal(rate({ stage, next: today }).score, 0);
  assert.equal(rate({ blocked: true, next: today }).score, 0);
});
