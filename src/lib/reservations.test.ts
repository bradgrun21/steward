import "./test-fixtures/enable-events";
import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { schema } from "@/db";
import { assess, availability, poolKey, setBooking, windowFor, type Hold } from "./reservations";
import { equipment } from "./reservation-data";
import { schedule } from "./event-plans";
import { distribute } from "./event-series";
import { saveManual } from "./manual-events";

test("Only simultaneous reservations compete for the same source, including setup and reset", () => {
  const booking = { item: "a", building: "b", before: 30, after: 15, quantity: 12, unit: "" };
  const hold = (plan: string, start: number, end: number): Hold => ({ plan, start, end, booking, destination: "Mission", title: plan });
  const a = hold("a", 0, 100), b = hold("b", 0, 50), c = hold("c", 50, 100);
  const other = { ...a, plan: "different", booking: { ...booking, building: "z" } };
  const all = [a, b, c, other, hold("adjacent", 100, 300)];
  assert.equal(availability(all, "a", poolKey(booking), 0, 100).peak, 12);
  assert.equal(assess(a, all).conflicts.length, 2);
  assert.equal(availability([...all, hold("d", 45, 60)], "a", poolKey(booking), 0, 100).peak, 24);
  assert.deepEqual(windowFor(3600000, 7200000, booking), { start: 1800000, end: 8100000 });
});

test("Recurring reservations, transfers, live counts, release and access boundaries", async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, users, locations, inventoryEntries: items, inventoryStock, eventPlans, calendarEvents } = schema;
  const [org] = await db.insert(organizations).values({ name: "Example", slug: "example" }).returning();
  const orgId = org.id;
  const [user] = await db.insert(users).values({ orgId, name: "Staff", email: "staff@example.org", passwordHash: "" }).returning();
  const [north, east] = await db.insert(locations).values([{ orgId, name: "North" }, { orgId, name: "East" }]).returning();
  const session = { org, user: { ...user, role: "staff" as const }, hidden: [], home: null, siteAdmin: false };
  const env = { STEWARD_INVENTORY_ENABLED: "true", STEWARD_ASSIST_ORG_ID: orgId, STEWARD_ASSIST_USER_IDS: user.id, STEWARD_MISSION_NORTH_ID: north.id, STEWARD_EDINBURG_ID: east.id, STEWARD_MISSION_SOUTH_ID: "", STEWARD_MISSION_WEST_ID: "" };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key]; process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old });
  }
  const [item] = await db.insert(items).values({ orgId, name: "Tables", buildingId: north.id, spot: "Rack", quantity: 8, state: "approved", proposedBy: user.id, category: "Tables" }).returning();
  await db.insert(inventoryStock).values([{ orgId, itemId: item.id, position: 1, buildingId: north.id, spot: "Cart", quantity: 2 }, { orgId, itemId: item.id, position: 2, buildingId: east.id, spot: "Shelf", quantity: 20 }]);
  const input = { title: "Training", date: "2027-03-03", start: "18:30", end: "20:00", location: "Hall", campus: "Edinburg", description: "", allDay: false, overnight: false };
  const { planId } = await saveManual(db, org, null, { ...input, count: 10 });
  assert.ok(planId);
  const { events } = await schedule(orgId, db);
  const booking = { item: item.id, building: north.id, quantity: 12, before: 30, after: 0, unit: "" };
  const fd = new FormData(); fd.set("scope", "all");
  for (const e of events.slice(1)) fd.append("also", e.id);
  await db.transaction(async tx => {
    await tx.update(eventPlans).set({ details: { campus: input.campus, equipment: [booking] } }).where(eq(eventPlans.id, planId));
    await distribute(tx, events[0], org.timezone, fd, { kind: "equipment", booking });
  });
  const overview = async () => equipment(db, session, await schedule(orgId, db));
  const first = await overview();
  assert.equal(first?.rows.length, 10);
  assert.ok(first?.rows.every(h => h.status === "Short 2" && h.transfer && h.peak === 0));
  assert.equal(first?.catalog.find(p => p.building === east.id)?.count, 20);
  await db.update(items).set({ quantity: 11 });
  assert.equal((await overview())?.rows[0].status, "Available");
  const details = { equipment: [booking] };
  setBooking(details, { ...booking, quantity: 0 });
  await db.update(eventPlans).set({ details }).where(eq(eventPlans.id, planId));
  await db.delete(calendarEvents).where(eq(calendarEvents.id, events[1].id));
  assert.equal((await overview())?.rows.length, 8);
  assert.equal((await db.select().from(items))[0].quantity, 11);
  process.env.STEWARD_ASSIST_USER_IDS = "";
  assert.equal(await overview(), null);
});
