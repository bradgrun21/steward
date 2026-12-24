// Fills an empty database with a sample organisation so the app can be tried
// out. Run with: npm run seed   (stop the dev server first)
import bcrypt from "bcryptjs";
import { getDb, schema } from "@/db";
import { newAssetCode } from "@/lib/asset-code";
import { addDays, todayIn } from "@/lib/dates";
import { recheckAccount } from "@/lib/utilities";
import { createWorkOrder } from "@/lib/work-orders";

const { organizations, users, locations, assets, pmTasks, workOrders, vendors, utilityAccounts, utilityBills, focusItems } = schema;

async function main() {
  const db = await getDb();
  if ((await db.select().from(organizations).limit(1)).length) {
    console.log("Database already has data; nothing to do.");
    return;
  }
  const tz = "America/Phoenix";
  const today = todayIn(tz);
  const [org] = await db
    .insert(organizations)
    .values({ name: "Demo Community Church", slug: "demo", timezone: tz, requireApproval: true, defaultNte: 500, extras: ["thermostats", "utilities"] })
    .returning();
  const hash = await bcrypt.hash("demo-password", 11);
  const [admin, tech] = await db
    .insert(users)
    .values([
      { orgId: org.id, name: "Alex Rivera", email: "admin@example.com", passwordHash: hash, role: "admin", siteAdmin: true },
      { orgId: org.id, name: "Sam Lee", email: "sam@example.com", passwordHash: hash, role: "staff" },
      { orgId: org.id, name: "Casey Morgan", email: "client@example.com", passwordHash: hash, role: "client", canApprove: true },
    ])
    .returning();

  const loc = async (name: string, parentId?: string) =>
    (await db.insert(locations).values({ orgId: org.id, name, parentId }).returning())[0].id;
  const worship = await loc("Worship Center");
  const sanctuary = await loc("Sanctuary", worship);
  const lobby = await loc("Lobby", worship);
  const roof = await loc("Roof", worship);
  const kids = await loc("Children's Building");
  const nursery = await loc("Nursery", kids);
  const kitchen = await loc("Kitchen", await loc("Fellowship Hall"));
  const grounds = await loc("Parking lot & grounds");

  const asset = async (v: Omit<typeof assets.$inferInsert, "orgId" | "code">) =>
    (await db.insert(assets).values({ ...v, orgId: org.id, code: await newAssetCode() }).returning())[0].id;
  const rtu1 = await asset({
    name: "Rooftop unit 1 (Sanctuary)", category: "HVAC", locationId: roof, manufacturer: "Trane", model: "YSC120",
    installDate: "2012-05-14", expectedLifeYears: 18, replacementCost: 28000,
    notes: "Filters: 20x25x2, qty 6. Disconnect is on the unit, north side.",
  });
  const rtu2 = await asset({
    name: "Rooftop unit 2 (Lobby)", category: "HVAC", locationId: roof, manufacturer: "Trane", model: "YSC072",
    installDate: "2019-09-03", warrantyExpires: addDays(today, 240), expectedLifeYears: 18, replacementCost: 16500,
  });
  const heater = await asset({
    name: "Water heater (Kitchen)", category: "Plumbing", locationId: kitchen, manufacturer: "Rheem", model: "G100-200",
    installDate: "2016-02-20", expectedLifeYears: 12, replacementCost: 7200,
  });
  await asset({
    name: "Fire alarm panel", category: "Fire & life safety", locationId: lobby, manufacturer: "Notifier", model: "NFS-320",
    installDate: "2014-08-01", expectedLifeYears: 20, replacementCost: 12000,
  });
  const dishwasher = await asset({
    name: "Commercial dishwasher", category: "Kitchen", locationId: kitchen, manufacturer: "Hobart", model: "AM15",
    installDate: "2021-03-11", expectedLifeYears: 15, replacementCost: 9800,
  });
  await asset({
    name: "Main audio console", category: "Audio / video / lighting", locationId: sanctuary, manufacturer: "Allen & Heath", model: "dLive S5000",
    installDate: "2020-01-15", expectedLifeYears: 10, replacementCost: 22000,
  });

  const [hvac, plumber, electric, grounds_co] = await db
    .insert(vendors)
    .values([
      { orgId: org.id, name: "Desert Air Mechanical", trades: ["HVAC"], contactName: "Dana", phone: "555-0110", email: "dispatch@desertair.example", preferred: true },
      { orgId: org.id, name: "Valley Plumbing Co.", trades: ["Plumbing", "Kitchen"], contactName: "Chris", phone: "555-0125", email: "service@valleyplumbing.example" },
      { orgId: org.id, name: "Brightline Electric", trades: ["Electrical"], phone: "555-0133" },
      { orgId: org.id, name: "Green Valley Landscaping", trades: ["Grounds"], contactName: "Maria", phone: "555-0150", email: "crew@greenvalley.example" },
    ])
    .returning();

  // Finished jobs with invoices, so the approval screen has pricing history to show.
  const { eq } = await import("drizzle-orm");
  const past = async (
    title: string,
    amount: number,
    daysAgo: number,
    vendorId: string,
    v: { assetId?: string; locationId?: string; category: string; notes?: string },
  ) => {
    const wo = await createWorkOrder({ orgId: org.id, title, source: "staff", createdById: admin.id, ...v });
    const when = new Date(Date.now() - daysAgo * 86400000);
    await db
      .update(workOrders)
      .set({ status: "done", createdAt: when, completedAt: when, vendorId, vendorStatus: "completed", invoiceAmount: amount, vendorNotes: v.notes ?? null, nte: 500 })
      .where(eq(workOrders.id, wo.id));
  };
  await past("Rooftop unit 1 not cooling, replaced capacitor", 285, 410, hvac.id, { assetId: rtu1, locationId: roof, category: "HVAC" });
  await past("Sanctuary warm on Sunday, condenser fan motor replaced", 780, 260, hvac.id, { assetId: rtu1, locationId: roof, category: "HVAC" });
  await past("Rooftop unit 1 low on refrigerant, leak check and recharge", 640, 95, hvac.id, { assetId: rtu1, locationId: roof, category: "HVAC" });
  await past("Lobby unit short cycling, replaced contactor", 320, 180, hvac.id, { assetId: rtu2, locationId: roof, category: "HVAC" });
  await past("Dishwasher not draining, cleared drain line", 240, 300, plumber.id, { assetId: dishwasher, locationId: kitchen, category: "Kitchen" });
  await past("Dishwasher leaking and not draining, replaced drain pump", 520, 120, plumber.id, { assetId: dishwasher, locationId: kitchen, category: "Kitchen" });
  await past("Kitchen floor drain backed up", 195, 200, plumber.id, { locationId: kitchen, category: "Plumbing" });
  await past("Lobby restroom toilet running, rebuilt flush valve", 165, 75, plumber.id, { locationId: lobby, category: "Plumbing" });
  await past("Parking lot lights out, replaced two LED drivers", 410, 150, electric.id, { locationId: grounds, category: "Electrical" });

  await db.insert(pmTasks).values([
    { orgId: org.id, title: "Replace HVAC filters, rooftop unit 1", instructions: "6 filters, 20x25x2. Write the date on each.", assetId: rtu1, locationId: roof, assignedToId: tech.id, intervalValue: 3, intervalUnit: "month", nextDueDate: addDays(today, 4), leadDays: 7 },
    { orgId: org.id, title: "Replace HVAC filters, rooftop unit 2", assetId: rtu2, locationId: roof, assignedToId: tech.id, intervalValue: 3, intervalUnit: "month", nextDueDate: addDays(today, 32), leadDays: 7 },
    { orgId: org.id, title: "Monthly fire extinguisher check", instructions: "Check gauge, pin and tag on every extinguisher. Initial the tag.", intervalValue: 1, intervalUnit: "month", nextDueDate: addDays(today, -2), leadDays: 5, compliance: true, authority: "Fire marshal", category: "Fire & life safety" },
    { orgId: org.id, title: "Annual backflow test", instructions: "Schedule the certified tester; file the report with the city.", locationId: grounds, intervalValue: 1, intervalUnit: "year", nextDueDate: addDays(today, 75), leadDays: 30, compliance: true, authority: "Water utility", requiresDocument: true, category: "Plumbing" },
    { orgId: org.id, title: "Fire sprinkler annual inspection", instructions: "Licensed sprinkler contractor inspects and tests the system, including the riser room. Get the signed report and new tag.", intervalValue: 1, intervalUnit: "year", nextDueDate: addDays(today, 20), leadDays: 30, compliance: true, authority: "Fire marshal", requiresDocument: true, category: "Fire & life safety" },
    { orgId: org.id, title: "Flush water heater", assetId: heater, locationId: kitchen, intervalValue: 6, intervalUnit: "month", nextDueDate: addDays(today, 110), leadDays: 14 },
  ]);

  // A monthly vendor visit: focus items added during the month go out with the reminder.
  const [weeds] = await db
    .insert(pmTasks)
    .values({ orgId: org.id, title: "Monthly weed pulling and trimming", instructions: "Pull weeds in all beds and along fence lines. Trim hedges and edge the walkways.", locationId: grounds, category: "Grounds", vendorId: grounds_co.id, reminderDays: 1, intervalValue: 1, intervalUnit: "month", nextDueDate: addDays(today, 12), leadDays: 7 })
    .returning();
  await db.insert(focusItems).values([
    { orgId: org.id, pmTaskId: weeds.id, note: "Weeds are coming up through the gravel by the north fence.", createdById: admin.id },
    { orgId: org.id, pmTaskId: weeds.id, note: "Hedge by the main sign is blocking the lettering.", createdById: tech.id },
  ]);

  await createWorkOrder({ orgId: org.id, title: "Water stain on ceiling near stage left", category: "Roofing", description: "About the size of a dinner plate. Showed up after Tuesday's rain.", priority: "urgent", source: "staff", locationId: sanctuary, createdById: admin.id, assignedToId: tech.id, dueDate: addDays(today, 1) });
  await createWorkOrder({ orgId: org.id, title: "Dishwasher not draining", priority: "high", source: "public", assetId: dishwasher, locationId: kitchen, reporterName: "Jordan (kitchen team)", reporterContact: "555-0142" });
  await createWorkOrder({ orgId: org.id, title: "Two parking lot lights out, row C", source: "staff", category: "Electrical", locationId: grounds, createdById: admin.id, dueDate: addDays(today, -3) });
  await createWorkOrder({ orgId: org.id, title: "Changing table strap is frayed", source: "public", locationId: nursery, reporterName: "Pat", priority: "normal" });
  const done = await createWorkOrder({ orgId: org.id, title: "Lobby door closer slamming", source: "staff", locationId: lobby, createdById: tech.id, assignedToId: tech.id });
  await db.update(workOrders).set({ status: "done", completedAt: new Date() }).where(eq(workOrders.id, done.id));

  // Two years of utility bills. The latest water bill jumps, as a leak would.
  const [power, water] = await db
    .insert(utilityAccounts)
    .values([
      { orgId: org.id, name: "Main building electric", type: "electric", provider: "City Power", accountNumber: "40-118-22", unit: "kWh" },
      { orgId: org.id, name: "Main building water", type: "water", provider: "City Water", accountNumber: "W-77120", unit: "gal" },
    ])
    .returning();
  const summer = [0.7, 0.68, 0.75, 0.9, 1.15, 1.45, 1.6, 1.58, 1.35, 1.0, 0.78, 0.72];
  const bills = [];
  for (let back = 23; back >= 0; back--) {
    const periodEnd = addDays(today, -back * 30 - 6);
    const month = Number(periodEnd.slice(5, 7)) - 1;
    const wobble = 1 + (((back * 37) % 11) - 5) / 100;
    const kwh = Math.round(14000 * summer[month] * wobble);
    bills.push({ orgId: org.id, accountId: power.id, periodEnd, days: 30, usage: kwh, cost: Math.round(kwh * 13.2 + 4200) });
    const gal = Math.round(42000 * (0.8 + summer[month] * 0.25) * wobble * (back === 0 ? 1.62 : 1));
    bills.push({ orgId: org.id, accountId: water.id, periodEnd, days: 30, usage: gal, cost: Math.round(gal * 0.62 + 3800) });
  }
  await db.insert(utilityBills).values(bills);
  await recheckAccount(power.id);
  await recheckAccount(water.id);

  console.log("Sample data loaded. Sign in as admin@example.com / demo-password");
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
