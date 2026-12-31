import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import type { Session } from "./auth";
import { installOwnerCalls, runDiscovery } from "./owner-discovery";
import { initial, opportunity, scanSources, type ScanSource } from "./owner-model";
import { ownerBook, saveRecord } from "./owner-store";

const card = opportunity.parse({
  id: "sample",
  name: "Sample site",
  cities: ["Mission"],
  service: "Cleaning",
  kind: "Project",
  reason: "Example",
  checked: "2026-12-27",
  email: "site@example.org",
});

test("private morning discovery", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, users, ownerBinding, ownerRecords } = schema;
  const [org] = await db.insert(organizations).values({ name: "Home", slug: "home" }).returning();
  const [owner] = await db
    .insert(users)
    .values({
      orgId: org.id,
      name: "Owner",
      email: "test@example.org",
      role: "admin",
      siteAdmin: true,
      passwordHash: "",
    })
    .returning();
  const session: Session = { org, user: { ...owner, role: "admin" }, home: null, siteAdmin: true, hidden: [] };
  const book = () => ownerBook(db, session);
  const calls: ScanSource[] = [];
  const read = async (source: ScanSource, day: string) => {
    calls.push(source);
    return [{ ...card, checked: day }];
  };
  const winter = new Date("2026-12-27T12:30:00Z");
  const original = process.env;
  process.env = { ...original, STEWARD_OWNER_FEED: "", STEWARD_OWNER_CALLS: "" };
  t.after(() => {
    process.env = original;
  });
  t.beforeEach(async () => {
    calls.length = 0;
    await db.delete(ownerRecords);
    await db.delete(ownerBinding);
    await db.update(users).set({ active: true });
    await db.insert(ownerBinding).values({ orgId: org.id, ownerId: owner.id });
  });

  await t.test("private call batches honor owner scope, existing notes, blocks and client visibility", async () => {
    const pick = { ...card, name: "Example trade", id: "trade", kind: "Prospect", cities: ["Harlingen"],
      phone: "(956) 555-0111", callBatch: "2026-12-30", market: { site: "Unknown", web: "Social only", trade: "Trade" } };
    const calls = [
      pick, { ...pick, name: "Repeat trade", id: "again", phone: "1-956-555-0111" },
      { ...pick, name: "Blocked duplicate", id: "another", phone: "9565550112" },
      { ...pick, name: "Existing LLC", id: "new-id", phone: "9565550113" },
    ];
    process.env.STEWARD_OWNER_CALLS = JSON.stringify(calls);
    try {
      await db.update(users).set({ active: false });
      assert.equal(await installOwnerCalls(db), undefined);
      await db.update(users).set({ active: true });
      await saveRecord(db, session, "lead:sample", 0, {
        card: { ...card, phone: "+1 956 555 0112" }, progress: { ...initial, blocked: true },
      });
      await saveRecord(db, session, "lead:existing", 0, {
        card: { ...pick, id: "existing", name: "Existing", market: undefined, callBatch: undefined, phone: "956-555-0113" },
        progress: { ...initial, notes: "Keep", stage: "Quoted", next: "2027-03-01" },
      });
      const first = await installOwnerCalls(db, winter);
      assert.deepEqual(first, { added: 1, ready: 1, scored: 3, problem: false });
      assert.equal((await installOwnerCalls(db, winter))?.added, 0);
      const { leads } = await book();
      const old = leads.find((l) => l.id === "existing")!;
      assert.equal(old.notes, "Keep");
      assert.equal(old.revision, 1);
      assert.equal(old.stage, "Quoted");
      assert.equal(old.market?.trade, "Trade");
      assert.ok(leads.find((l) => l.id === "sample")!.blocked);
      process.env.STEWARD_OWNER_CALLS = "malformed";
      await assert.rejects(installOwnerCalls(db));
      process.env.STEWARD_OWNER_CALLS = "";
      assert.equal((await book()).leads.find(l => l.id === "trade")?.callBatch, pick.callBatch);
    } finally {
      process.env.STEWARD_OWNER_CALLS = "";
    }
  });

  await t.test("no reads or writes without an active, bound owner", async () => {
    await db.update(users).set({ active: false });
    await runDiscovery(db, winter, read);
    await db.delete(ownerBinding);
    await db.update(users).set({ active: true });
    await runDiscovery(db, winter, read);
    assert.deepEqual(calls, []);
    assert.deepEqual(await db.select().from(ownerRecords), []);
  });

  await t.test("6:30 Central in winter and summer, concurrent scans count each new lead once", async () => {
    for (const at of [winter, new Date("2027-07-01T11:30:00Z")]) {
      calls.length = 0;
      await runDiscovery(db, new Date(at.getTime() - 1), read);
      assert.equal(calls.length, 0);
      await Promise.all([runDiscovery(db, at, read), runDiscovery(db, at, read)]);
      assert.deepEqual(new Set(calls), new Set(scanSources));
      const { leads, discovery, problem } = await book();
      assert.equal(problem, false);
      assert.equal(leads.length, 1);
      assert.equal(discovery?.day, at.toISOString().slice(0, 10));
      assert.equal(discovery?.attempt, 1);
      assert.deepEqual(discovery?.ids, at === winter ? [card.id] : []);
      if (at === winter) {
        const progress = { ...initial, stage: "Contacted", notes: "Keep", next: "2027-07-05" };
        assert.ok(await saveRecord(db, session, "lead:" + card.id, leads[0].revision, { card, progress }));
      } else {
        assert.equal(leads[0].stage, "Contacted");
        assert.equal(leads[0].notes, "Keep");
        assert.equal(leads[0].next, "2027-07-05");
      }
    }
  });

  await t.test("one unavailable source leaves other leads visible, retries merge only new IDs", async () => {
    const scan = (minutes: number) =>
      runDiscovery(db, new Date(winter.getTime() + minutes * 60_000), async (source, day) => {
        if (source !== "TABC") return read(source, day);
        calls.push(source);
        if (minutes < 60) throw new Error("fixture");
        return [card, { ...card, id: "second", name: "Second site" }];
      });
    await scan(0);
    const partial = await book();
    assert.deepEqual(partial.discovery?.failed, ["TABC"]);
    assert.deepEqual(partial.discovery?.ids, [card.id]);
    assert.equal(partial.leads.length, 1);
    calls.length = 0;
    await scan(59);
    assert.deepEqual(calls, []);
    await scan(60);
    await scan(120);
    assert.deepEqual(calls, ["TABC"]);
    const complete = await book();
    assert.deepEqual(complete.discovery?.failed, []);
    assert.equal(complete.discovery?.attempt, 2);
    assert.deepEqual(complete.discovery?.ids.slice().sort(), [card.id, "second"]);
    assert.equal(complete.leads.length, 2);
  });

  await t.test("losing the owner binding during a fetch discards the entire batch", async () => {
    await runDiscovery(db, winter, async (source) => {
      if (source === "TABC") await db.delete(ownerBinding);
      return [card];
    });
    assert.deepEqual(await db.select().from(ownerRecords), []);
  });

  await t.test("all matching leads survive long lists, overlapping sources and retries", async () => {
    const permits = Array.from({ length: 251 }, (_, i) => ({
      ...card,
      kind: "Permit" as const,
      id: "permit-" + i,
    }));
    await runDiscovery(db, winter, async (source) => {
      if (source === "TABC") return permits;
      throw new Error("fixture");
    });
    assert.equal((await book()).leads.length, 251);
    await runDiscovery(db, new Date(winter.getTime() + 3_600_000), async () => [
      ...permits,
      ...permits.map((_, i) => ({ ...card, id: "project-" + i })),
    ]);
    const { leads, discovery } = await book();
    assert.equal(leads.filter((l) => l.kind === "Permit").length, 251);
    assert.equal(leads.length, 502);
    assert.equal(discovery?.ids.length, 502);
    assert.deepEqual(new Set(discovery?.ids), new Set(leads.map((l) => l.id)));
  });

  await t.test("upgrade backfills once and preserves earlier IDs, notes and stage", async () => {
    const scope = { ownerId: owner.id, orgId: org.id };
    await db.insert(ownerRecords).values([
      {
        ...scope,
        key: "lead:" + card.id,
        content: { card, progress: { ...initial, stage: "Contacted", notes: "Keep" } },
      },
      {
        ...scope,
        key: "discovery:daily",
        content: { day: card.checked, at: winter.toISOString(), attempt: 1, ids: [card.id], failed: [], issues: [] },
      },
    ]);
    const incoming = async (source: ScanSource, day: string) => [
      ...(await read(source, day)),
      { ...card, id: "extra" },
    ];
    await runDiscovery(db, winter, incoming);
    await runDiscovery(db, winter, incoming);
    const { leads, discovery } = await book();
    assert.equal(calls.length, scanSources.length);
    assert.deepEqual(discovery?.ids, [card.id, "extra"]);
    assert.equal(leads.find((l) => l.id === card.id)?.notes, "Keep");
    assert.equal(leads.find((l) => l.id === card.id)?.stage, "Contacted");
    assert.equal(discovery?.fullScan, true);
  });

  await t.test("stops after three failed attempts and resets the next day", async () => {
    const scan = (hours: number) =>
      runDiscovery(db, new Date(winter.getTime() + hours * 3_600_000), async (source) => {
        calls.push(source);
        throw new Error("fixture");
      });
    for (const hours of [0, 1, 2, 3]) await scan(hours);
    assert.equal(calls.length, 3 * scanSources.length);
    const { discovery, leads } = await book();
    assert.equal(discovery?.attempt, 3);
    assert.deepEqual(new Set(discovery?.failed), new Set(scanSources));
    assert.deepEqual(leads, []);
    await scan(24);
    assert.equal(calls.length, 4 * scanSources.length);
    assert.equal((await book()).discovery?.attempt, 1);
  });
});
