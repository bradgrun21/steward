import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { decide } from "./owner-research";
import { callScript, scriptFor } from "./owner-script";
import { initial, opportunity, decision, type Lead } from "./owner-model";
import { installDecisions, runContactResearch } from "./owner-enrichment";
import { changeLead } from "./owner-outreach";
import { importCards, ownerBook, savedCard } from "./owner-store";

const date = "2026-12-31";
const now = new Date(date + "T18:00:00Z");
const card = opportunity.parse({ id: "oak", name: "Oak Hall", kind: "Permit", service: "Cleaning",
  cities: ["Mission"], portal: "https://example.org", reason: "500 N Main Rd STE 3, Mission. Filing.", checked: date });
const direct = "956-555-0123";
const email = "alex@example.org";
const src = "https://example.org/staff";
const quote = "Oak Hall, Mission, 500 North Main Road #3. Manager Alex Green. Direct: " + direct + " " + email;
function line(text = direct + "|" + email + "|Manager|Alex Green|direct", cited_text = quote) {
  return { type: "text" as const, text, citations: [{ title: null, url: src, encrypted_index: "fixture",
    type: "web_search_result_location" as const, cited_text }] };
}

test("direct work contacts require a named, cited role, exact business and location", () => {
  const found = decide(card, [line()], date);
  assert.equal(found.person, "Alex Green");
  assert.equal(found.direct, direct);
  assert.equal(found.email, email);
  assert.equal(found.office, "");
  for (const text of [quote.replace("North", "South"), quote.replace("#3", "#31"),
    quote.replace("Mission", "Alamo"), quote.replace("Oak Hall", "Different Hall"), "Cell " + quote]) {
    assert.equal(decide(card, [line("Unrelated", quote), line(undefined, text)], date).person, "");
  }
  const shared = decide(card, [line(undefined, quote.replace("Direct:", "Office:"))], date);
  assert.equal(shared.direct, "");
  assert.equal(shared.office, direct);
  const personOnly = decide(card, [line("||Manager|Alex Green|office")], date);
  assert.equal(personOnly.person, "Alex Green");
  assert.equal(personOnly.direct, "");
  assert.equal(decision.safeParse({ ...found, person: "" }).success, false);
  assert.equal(decision.safeParse({ ...found, sources: ["javascript:void(0)"] }).success, false);
});

test("call guide selects a trade even with a web opportunity and respects buyer routes", () => {
  const trade: Lead = { ...card, ...initial, revision: 0, kind: "Prospect", person: "Alex Green",
    market: { site: "Mobile", trade: "Trade", web: "Social only" } };
  assert.equal(scriptFor(trade), "Contractor");
  const script = callScript(trade).flat().join(" ");
  for (const part of ["Alex Green", "accepting new clients", "lunch", "15-minute video", "short video", "invoices"])
    assert.ok(script.includes(part));
  assert.equal(scriptFor({ ...trade, kind: "Bid" }), "Vendor intake");
  assert.equal(scriptFor({ ...card, ...initial, revision: 1 }), "Facilities");
});

test("contact jobs remain private, idempotent and independent of the lead’s progress", async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [org] = await db.insert(schema.organizations).values({ name: "Home", slug: "home" }).returning();
  const [owner] = await db.insert(schema.users).values({ orgId: org.id, name: "Owner", siteAdmin: true,
    role: "admin", email: "owner@example.org", passwordHash: "" }).returning();
  const session = { org, user: { ...owner, role: "admin" as const }, home: null, siteAdmin: true, hidden: [] };
  const scope = { orgId: org.id, ownerId: owner.id };
  const original = process.env;
  process.env = { ...original, STEWARD_OWNER_CALLS: "", STEWARD_OWNER_FEED: "" };
  t.after(() => { process.env = original; });
  let searches = 0;
  const search = async () => { searches++; return [line()]; };
  const run = (ms = 0) => runContactResearch(db, new Date(+now + ms), search);
  const book = async () => (await ownerBook(db, session)).leads;
  const batch = [{ ...card, result: { ...decide(card, [line()], date), best: "Use this business line." } }];
  assert.equal(await installDecisions(db, session, batch, now), undefined);
  await run();
  assert.equal(searches, 0);
  await db.insert(schema.ownerBinding).values(scope);
  t.beforeEach(async () => {
    searches = 0;
    process.env.STEWARD_OWNER_FEED = "";
    await db.delete(schema.ownerRecords);
  });
  await t.test("no contact upload outside the home owner session or for another business", async () => {
    await importCards(db, session, JSON.stringify([card]));
    assert.equal(await installDecisions(db, null, batch, now), undefined);
    assert.equal(await installDecisions(db, { ...session, siteAdmin: false }, batch, now), undefined);
    assert.equal(await installDecisions(db, session, [...batch, ...batch], now), undefined);
    assert.equal((await installDecisions(db, session, [{ ...batch[0], name: "Other" }], now))?.matched, 0);
    assert.equal((await book())[0].lookup, undefined);
  });
  await t.test("a scan or import is searched once even when workers overlap", async () => {
    await importCards(db, session, JSON.stringify([card]));
    await Promise.all([run(), run()]);
    await run(600000);
    assert.equal(searches, 1);
    const [l] = await book();
    assert.equal(l.phone, direct);
    assert.equal(l.email, email);
    assert.equal(l.person, "Alex Green");
    assert.equal(l.revision, 1);
    assert.equal(savedCard(l).phone, "");
    assert.equal(l.review, undefined);
    assert.deepEqual(await installDecisions(db, session, batch, now), { total: 1, matched: 1, added: 1 });
    assert.equal((await installDecisions(db, session, batch, now))?.added, 0);
    assert.equal((await book())[0].lookup?.result?.best, "Use this business line.");
  });
  await t.test("feed-only lead, manual correction, named number logging and sharing a blocked number", async () => {
    process.env.STEWARD_OWNER_FEED = JSON.stringify([{ ...card, phone: "956-555-0124" }]);
    await installDecisions(db, session, batch, now);
    await changeLead(db, session, card.id, 0, { mode: "contact", checked: false, details: {
      person: "Pat Sample", contact: "Desk", phone: "956-555-0100", email: "", source: "", verifiedOn: "",
    } });
    const [edited] = await book();
    assert.equal(edited.person, "Pat Sample");
    assert.equal(edited.email, "");
    assert.equal(edited.lookup?.result?.person, "Alex Green");
    await changeLead(db, session, card.id, 1, { mode: "call", line: "direct", outcome: "Do not contact", next: "" });
    assert.equal((await book())[0].history?.[0].to, direct);
    await importCards(db, session, JSON.stringify([{ ...card, id: "shared", phone: direct }]));
    await run();
    assert.equal(searches, 0);
    assert.ok((await changeLead(db, session, "shared", 1, { mode: "call", outcome: "Spoke", next: "" })).error);
  });
  await t.test("retry transient failures, stop at three, never send", async () => {
    await importCards(db, session, JSON.stringify([card]));
    for (const hours of [0, 0.5, 1, 3, 5]) {
      await runContactResearch(db, new Date(+now + hours * 3600000), async () => { searches++; throw Error(); });
    }
    assert.equal(searches, 3);
    const [l] = await book();
    assert.equal(l.lookup?.status, "Unavailable");
    assert.equal(l.history, undefined);
  });
  await t.test("a reviewed import needs no additional search", async () => {
    await importCards(db, session, JSON.stringify([{ ...card, decision: decide(card, [line()], date) }]));
    await run();
    assert.equal(searches, 0);
    assert.equal((await book())[0].phone, direct);
  });
  await t.test("an unlisted permit gets one later attempt, with no repeated daily charges", async () => {
    await importCards(db, session, JSON.stringify([card]));
    for (const days of [0, 1, 13, 14, 28]) {
      await runContactResearch(db, new Date(+now + days * 86400000), async () => { searches++; return []; });
    }
    assert.equal(searches, 2);
    assert.equal((await book())[0].lookup?.status, "Checked");
  });
});
