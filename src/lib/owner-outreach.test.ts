import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import type { Session } from "./auth";
import { todayIn } from "./dates";
import { installDecisions } from "./owner-enrichment";
import { leadNumbers, leadReferences, opportunity, tracking, type Review } from "./owner-model";
import { changeLead, type Delivery } from "./owner-outreach";
import { importCards, ownerBook, savedCard, saveRecord } from "./owner-store";

const card = opportunity.parse({
  id: "sample",
  name: "Example complex",
  kind: "Prospect",
  cities: ["Mission"],
  reason: "Sample site",
  service: "Cleaning",
  checked: "2026-12-27",
  phone: "(956) 555-0100",
  email: "office@example.org",
  cc: ["manager@example.org"],
});
const email = { mode: "review", channel: "Email", subject: "Site visit", body: "Would a walkthrough help?" };
const sms = { ...email, channel: "Text", subject: "" };
const stop = { mode: "call", outcome: "Do not contact", next: "2027-01-03" };
const approve = (token: string) => ({ mode: "approve", token, approved: true, permission: true });

test("owner outreach with in-memory data and injected delivery", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, users, ownerBinding, ownerRecords } = schema;
  const [org] = await db.insert(organizations).values({ name: "Home", slug: "home" }).returning();
  const [owner, other] = await db
    .insert(users)
    .values(
      ["owner", "other"].map((name) => ({
        orgId: org.id,
        name,
        email: name + "@example.org",
        role: "admin" as const,
        siteAdmin: true,
        passwordHash: "",
      })),
    )
    .returning();
  const session: Session = { org, user: { ...owner, role: "admin" }, home: null, siteAdmin: true, hidden: [] };
  await db.insert(ownerBinding).values({ orgId: org.id, ownerId: owner.id });

  const previous = process.env;
  t.after(() => {
    process.env = previous;
  });
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected network call");
  });
  const sent: Review[] = [];
  let result: Delivery | "throw";
  async function send(copy: Review): Promise<Delivery> {
    sent.push(copy);
    if (result === "throw") throw new Error("Unknown outcome");
    return result;
  }
  const current = async () => (await ownerBook(db, session)).leads.find((l) => l.id === card.id)!;
  const change = (revision: number, action: unknown) => changeLead(db, session, card.id, revision, action, send);
  const draft = async (action = email) => {
    assert.ok((await change((await current()).revision, action)).notice);
    const saved = await current();
    assert.equal(saved.review?.state, "Review");
    assert.equal(sent.length, 0);
    return { revision: saved.revision, confirmation: approve(saved.review!.token) };
  };
  t.beforeEach(async () => {
    process.env = { ...previous, STEWARD_OWNER_FEED: "", STEWARD_OWNER_CALLS: "", EMAIL_FROM: "sender@example.org", RESEND_API_KEY: "fixture" };
    sent.length = 0;
    result = "accepted";
    await db.delete(ownerRecords);
    await db.update(users).set({ active: true });
    assert.equal(await importCards(db, session, JSON.stringify([card])), 1);
  });
  t.afterEach(() => {
    assert.equal(network.mock.callCount(), 0);
  });

  await t.test("only the active pinned owner can review or approve", async () => {
    const { revision, confirmation } = await draft();
    for (const denied of [null, { ...session, home: org }, { ...session, user: { ...session.user, id: other.id } }]) {
      await assert.rejects(changeLead(db, denied, card.id, revision, email, send), /No access/);
      await assert.rejects(changeLead(db, denied, card.id, revision, confirmation, send), /No access/);
    }
    await db.update(users).set({ active: false });
    await assert.rejects(change(revision, confirmation), /No access/);
    assert.equal(sent.length, 0);
  });

  await t.test("review is inert and approval requires consent, permission, token and current revision", async () => {
    const { revision, confirmation } = await draft();
    for (const invalid of [
      { approved: false },
      { approved: "true" },
      { permission: false },
      { permission: undefined },
      { token: randomUUID() },
      { token: undefined },
    ])
      assert.ok((await change(revision, { ...confirmation, ...invalid })).error);
    assert.ok((await change(revision - 1, confirmation)).error);
    assert.equal((await current()).revision, revision);
    assert.equal(sent.length, 0);
  });

  await t.test("concurrent approvals consume one immutable message and cannot be replayed", async () => {
    const spoof = { to: "wrong@example.org", cc: [], sender: "fake@example.org" };
    const { revision, confirmation } = await draft({ ...email, ...spoof });
    const stored = (await current()).review!;
    assert.equal(stored.to, card.email);
    assert.equal(stored.sender, "sender@example.org");
    assert.deepEqual(stored.cc, card.cc);
    const injected = { ...confirmation, ...spoof, body: "unreviewed", subject: "changed", channel: "Text" };
    const replies = await Promise.all([change(revision, injected), change(revision, injected)]);
    assert.equal(replies.filter((r) => r.notice).length, 1);
    assert.equal(replies.filter((r) => r.error).length, 1);
    const saved = await current();
    assert.equal(saved.review, undefined);
    assert.equal(saved.stage, "Contacted");
    assert.equal(saved.history?.[0].action, "Email accepted");
    assert.equal(saved.history?.[0].message?.body, email.body);
    assert.ok((await change(saved.revision, confirmation)).error);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], { ...stored, state: "Sending", at: sent[0].at });
  });

  await t.test(
    "draft replacement, sender changes, cancellation and recipient changes invalidate approval",
    async () => {
      const first = await draft();
      const second = await draft({ ...email, body: "Revised" });
      assert.ok((await change(second.revision, first.confirmation)).error);
      process.env.EMAIL_FROM = "different@example.org";
      assert.ok((await change(second.revision, second.confirmation)).error);
      process.env.EMAIL_FROM = "sender@example.org";
      process.env.STEWARD_OWNER_FEED = JSON.stringify([{ ...card, cc: ["changed@example.org"] }]);
      assert.ok((await change(second.revision, second.confirmation)).error);
      process.env.STEWARD_OWNER_FEED = JSON.stringify([{ ...card, email: "changed@example.org" }]);
      assert.ok((await change(second.revision, second.confirmation)).error);
      assert.ok((await change(second.revision, { mode: "cancel" })).notice);
      assert.equal((await current()).review, undefined);
      assert.ok((await change((await current()).revision, second.confirmation)).error);
      assert.equal(sent.length, 0);
    },
  );

  await t.test("manual research requires evidence to verify and replaces the old approved destination", async () => {
    const { revision, confirmation } = await draft();
    const details = {
      person: "Sample Manager",
      contact: "Manager",
      email: "new@example.org",
      phone: "956-555-0101",
      source: "",
      verifiedOn: "2000-01-01",
    };
    const update = { mode: "contact", checked: true, details };
    assert.ok((await change(revision, update)).error);
    const source = "https://example.org/contact";
    assert.ok((await change(revision, { ...update, details: { ...details, source } })).notice);
    const saved = await current();
    assert.equal(saved.review, undefined);
    assert.equal(saved.researched?.source, source);
    assert.equal(saved.verifiedOn, todayIn("America/Chicago"));
    assert.equal(saved.phone, details.phone);
    assert.ok((await change(saved.revision, confirmation)).error);
    await draft();
    assert.equal((await current()).review?.to, details.email);
  });

  await t.test("a feed-only lead can lose its last phone and portal and retain corrections across progress edits", async () => {
    await db.delete(ownerRecords);
    const portal = "https://example.org/listing";
    const feed = JSON.stringify([{ ...card, portal, email: "", cc: [], draft: "Contact " + card.name }]);
    process.env.STEWARD_OWNER_FEED = feed;
    assert.equal((await current()).revision, 0);
    const edit = {
      mode: "contact", businessName: "Updated complex", checked: false,
      details: { person: "", contact: "", phone: card.phone, email: "", source: portal, verifiedOn: "" },
      removePhones: ["+1 956 555 0100"], removeSources: [portal],
    };
    assert.ok((await change(0, edit)).notice);
    assert.ok((await change(0, { ...edit, businessName: "Stale" })).error);
    const saved = await current();
    assert.equal(saved.name, edit.businessName);
    assert.equal(saved.phone, "");
    assert.equal(saved.portal, "");
    assert.equal(saved.draft, "");
    assert.equal(saved.researched?.source, "");
    assert.ok(await saveRecord(db, session, "lead:" + card.id, saved.revision, {
      card: savedCard(saved), progress: tracking.parse({ ...saved, notes: "Check address" }),
    }));
    for (const source of ["", feed]) {
      process.env.STEWARD_OWNER_FEED = source;
      const reloaded = await current();
      assert.equal(reloaded.name, edit.businessName);
      assert.equal(reloaded.notes, "Check address");
      assert.equal(reloaded.phone, "");
      assert.equal(reloaded.email, "");
      assert.equal(reloaded.portal, "");
      assert.equal(leadReferences(reloaded).size, 0);
      assert.ok((await change(reloaded.revision, sms)).error);
    }
  });

  await t.test("removing a shared number and link clears all roles on this lead only and invalidates approval", async () => {
    const source = "https://example.org/contact";
    const keep = "https://example.org/staff";
    const result = {
      person: "Jamie Example", role: "Manager", checked: card.checked,
      direct: "+1 956 555 0100", office: "956-555-0100", best: "Call " + card.phone, note: card.phone,
      sources: [source, keep],
    };
    process.env.STEWARD_OWNER_FEED = JSON.stringify([
      { ...card, portal: source, sources: [{ label: "Listing", href: source }], decision: result },
      { ...card, id: "shared", name: "Neighbor", portal: source },
    ]);
    assert.equal((await installDecisions(db, session, [{ ...card, result }]))?.added, 1);
    const details = { person: result.person, contact: result.role, email: card.email, phone: card.phone, source, verifiedOn: "" };
    assert.ok((await change((await current()).revision, { mode: "contact", checked: true, details })).notice);
    const { revision, confirmation } = await draft();
    const edit = { mode: "contact", checked: false, details, removePhones: [result.office], removeSources: [source] };
    assert.ok((await change(revision - 1, edit)).error);
    assert.ok((await change(revision, { ...edit, removePhones: ["956-555-0199"] })).error);
    assert.ok((await change(revision, { ...edit, removeSources: ["https://example.org/other"] })).error);
    assert.equal((await current()).review?.token, confirmation.token);
    assert.ok((await change(revision, edit)).notice);
    const saved = await current();
    assert.deepEqual(leadNumbers(saved), []);
    assert.deepEqual([...leadReferences(saved).keys()], [keep]);
    assert.equal(saved.researched?.source, "");
    assert.equal(saved.verifiedOn, "");
    for (const research of [saved.decision, saved.lookup?.result]) {
      assert.ok(research);
      assert.deepEqual(research.sources, [keep]);
      assert.equal(research.direct, "");
      assert.equal(research.office, "");
      assert.doesNotMatch(research.best + research.note, /555/);
    }
    const neighbor = (await ownerBook(db, session)).leads.find(l => l.id === "shared");
    assert.equal(neighbor?.phone, card.phone);
    assert.equal(neighbor?.portal, source);
    assert.equal(saved.review, undefined);
    assert.ok((await change(saved.revision, confirmation)).error);
    assert.equal(sent.length, 0);
  });

  await t.test("replacing the saved line retires the old directory match and stale text approval", async () => {
    const result = {
      person: "Jo Example", role: "Owner", checked: card.checked, direct: "+1 956 555 0100",
      office: "956-555-0110", best: "Call the owner", sources: ["https://example.org/staff"],
    };
    await installDecisions(db, session, [{ ...card, result }]);
    const { revision, confirmation } = await draft(sms);
    const details = { person: "Jordan", contact: "Owner", email: "", phone: "956-555-0155", source: "", verifiedOn: "" };
    const edit = { mode: "contact", checked: false, details };
    assert.ok((await change(revision, { ...edit, businessName: "  " })).error);
    assert.ok((await change(revision, edit)).notice);
    const corrected = await current();
    assert.equal(corrected.person, details.person);
    assert.deepEqual(leadNumbers(corrected), ["9565550155", "9565550110"]);
    assert.ok((await change(corrected.revision, confirmation)).error);
    assert.ok((await change(corrected.revision, { ...stop, outcome: "Spoke", line: "direct" })).error);
    await draft(sms);
    assert.equal((await current()).review?.to, details.phone);
  });

  await t.test("removal prevents outreach and reimport until restoration, preserving progress but discarding drafts", async () => {
    const call = { ...stop, outcome: "Spoke" };
    assert.ok((await change((await current()).revision, call)).notice);
    const { revision, confirmation } = await draft();
    const remove = { mode: "remove" };
    const restore = { mode: "restoreLead" };
    assert.ok((await change(revision - 1, remove)).error);
    assert.ok((await change(revision, remove)).notice);
    assert.equal(await importCards(db, session, JSON.stringify([card])), 0);
    const book = await ownerBook(db, session);
    assert.equal(book.leads.length, 0);
    assert.deepEqual(book.removed.map(l => l.id), [card.id]);
    const removed = book.removed[0];
    assert.equal(removed.review, undefined);
    for (const action of [confirmation, email, sms, call, { mode: "restore" }])
      assert.ok((await change(removed.revision, action)).error);
    assert.ok((await change(revision, restore)).error);
    assert.ok((await change(removed.revision, restore)).notice);
    const restored = await current();
    assert.equal((await ownerBook(db, session)).removed.length, 0);
    assert.equal(restored.stage, "Contacted");
    assert.equal(restored.next, call.next);
    assert.equal(restored.history?.[0].action, call.outcome);
    assert.equal(restored.review, undefined);
    assert.ok((await change(restored.revision, confirmation)).error);
    await draft();
  });

  await t.test("removing or restoring a lead cannot bypass a do-not-contact block", async () => {
    assert.ok((await change((await current()).revision, stop)).notice);
    const blocked = await current();
    for (const mode of ["remove", "restoreLead"]) assert.ok((await change(blocked.revision, { mode })).error);
    assert.ok((await current()).blocked);
    assert.equal((await ownerBook(db, session)).removed.length, 0);
  });

  await t.test("ambiguous delivery locks the lead until an explicit check without retry", async () => {
    result = "throw";
    const { revision, confirmation } = await draft();
    assert.ok((await change(revision, confirmation)).error);
    const held = await current();
    assert.equal(held.review?.state, "Uncertain");
    assert.equal(held.history?.[0].action, "Email uncertain");
    assert.equal(held.stage, "New");
    for (const action of [confirmation, { mode: "cancel" }, email, { mode: "resolve", verified: false }]) {
      assert.ok((await change(held.revision, action)).error);
    }
    assert.ok((await change(held.revision, { mode: "resolve", verified: true })).notice);
    const cleared = await current();
    assert.equal(cleared.review, undefined);
    assert.equal(cleared.history?.[0].action, "Cleared after check");
    assert.ok((await change(cleared.revision, confirmation)).error);
    assert.equal(sent.length, 1);
  });

  await t.test("rejection consumes approval and keeps the lead new", async () => {
    result = "failed";
    const { revision, confirmation } = await draft();
    assert.ok((await change(revision, confirmation)).error);
    const failed = await current();
    assert.equal(failed.history?.[0].action, "Email failed");
    assert.equal(failed.stage, "New");
    assert.equal(failed.review, undefined);
    assert.ok((await change(failed.revision, confirmation)).error);
    assert.equal(sent.length, 1);
  });

  await t.test("text approval hands off only the reviewed text once and never sends or marks it sent", async () => {
    const { revision, confirmation } = await draft(sms);
    assert.ok((await change(revision, { ...confirmation, permission: false })).error);
    const handoff = await change(revision, { ...confirmation, to: "9565550123", body: "changed" });
    assert.deepEqual(handoff.text, { phone: "+19565550100", body: sms.body });
    const saved = await current();
    assert.equal(saved.history?.[0].action, "Text approved");
    assert.equal(saved.stage, "New");
    assert.equal(saved.review, undefined);
    assert.ok((await change(saved.revision, confirmation)).error);
    assert.equal(sent.length, 0);
  });

  await t.test(
    "do not contact clears drafts and follow-ups and suppresses matching recipients on other leads",
    async () => {
      const { revision, confirmation } = await draft();
      assert.ok((await change(revision, stop)).notice);
      const saved = await current();
      assert.ok(saved.blocked);
      assert.equal(saved.next, "");
      assert.equal(saved.review, undefined);
      for (const action of [confirmation, email, sms]) assert.ok((await change(saved.revision, action)).error);
      const otherSites = [
        { ...card, id: "same", email: "OFFICE@example.org", phone: "+1 956 555 0100" },
        { ...card, id: "copy", email: "neighbor@example.org", cc: [card.email] },
      ];
      assert.equal(await importCards(db, session, JSON.stringify(otherSites)), 2);
      for (const action of [email, sms, { ...stop, outcome: "Spoke" }]) {
        assert.ok((await changeLead(db, session, "same", 1, action, send)).error);
      }
      assert.ok((await changeLead(db, session, "copy", 1, email, send)).error);
      assert.equal(sent.length, 0);
    },
  );

  await t.test("a new do-not-contact on another lead blocks an already reviewed email", async () => {
    const { revision, confirmation } = await draft();
    assert.equal(await importCards(db, session, JSON.stringify([{ ...card, id: "copy" }])), 1);
    assert.ok((await changeLead(db, session, "copy", 1, stop, send)).notice);
    assert.ok((await change(revision, confirmation)).error);
    assert.equal(sent.length, 0);
  });
});
