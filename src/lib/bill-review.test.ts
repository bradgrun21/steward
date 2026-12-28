import { strict as assert } from "node:assert";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import type { BillRow } from "@/app/actions/invoice-upload";
import { billTargets, type BillTarget } from "./invoices";
import { localInsight } from "./reply-insight";
import { reviewBill, suggestBill } from "./bill-review";

const bill: BillRow = {
  kind: "invoice", scope: "work", vendor: "Demo HVAC, LLC", description: "",
  date: "2026-12-28", amount: "975.00", invoiceNumber: "INV-007", trade: "HVAC",
  vendorAddress: "", vendorPhone: "", vendorEmail: "", items: [], unsure: [], duplicate: null, attachTo: "",
};
const target: BillTarget = {
  id: "a", number: 57, title: "AC in lobby", vendorId: "v", vendorName: "Demo HVAC", location: "Mission",
};
const other = { ...target, id: "b", number: 18, title: "Replace air handler", location: "Edinburg" };
const item = (description: string, amount: string) => ({ description, amount, quantity: "", detail: "", unit: "", unitName: "", assetId: "" });

test("forwarding matches a clear work order reference or uniquely corroborated vendor", () => {
  const pick = (changes: Partial<BillRow>, jobs = [target, other]) => suggestBill({ ...bill, ...changes }, jobs).attachTo;
  assert.equal(pick({ workOrderNumber: 57 }), "a");
  assert.equal(pick({ subject: "Fwd: Invoice #1234 for WO #57" }), "a");
  assert.equal(pick({ sourceFilename: "Invoice_WO_00018.pdf" }), "b");
  assert.equal(pick({}), "");
  assert.equal(pick({}, [target]), "a");
  assert.equal(pick({ description: "Compressor in Edinburg" }), "b");
  assert.equal(pick({ description: "AC in lobby" }), "a");
  assert.equal(pick({ description: "AC in lobby, Edinburg" }), "");
  assert.equal(pick({ vendor: "Acme" }, [target]), "");
  assert.equal(pick({ subject: "Invoice #57 and PO #18" }), "");
  assert.equal(pick({ subject: "WO #57", vendor: "Acme" }, [target]), "");
  assert.equal(pick({ workOrderNumber: 58 }, [target]), "");
  for (const subject of [
    "WO #57-58", "WO 57A", "Work order #57 and #18", "WO #57/58", "WO #57 for WO #18",
    "WO 57 and WO #X", "WO #", "Work orders 57, 58", "Work order 57 to 58", "WO #ABC57",
    "Work order #57 or 58", "WO #0", "WO 2147483648", "WO #57 #58",
  ]) {
    assert.equal(pick({ subject }, [target]), "", subject);
  }
  assert.equal(pick({ subject: "WO 18", workOrderNumber: 57 }), "");
  assert.equal(pick({ subject: "WO 18", sourceFilename: "WO57.pdf" }), "");
  assert.equal(pick({ workOrderNumber: 57 }, [{ ...target, billed: true }, other]), "");
  assert.equal(pick({ workOrderNumber: 57, kind: "quote" }, [{ ...target, billed: true }, other]), "a");
  assert.equal(pick({ description: "AC in lobby" }, [{ ...target, billed: true }, other]), "");
});

test("total, service, item, duplicate and mismatch checks stay independent", () => {
  const baseline = { ...target, estimateCents: 82500, nteCents: 50000, serviceCents: 12500, laborCents: 22500 };
  const over = reviewBill(bill, baseline);
  assert.match(over.flags.join(" "), /\$150 above the \$825/);
  assert.match(over.flags.join(" "), /\$475 over the \$500/);
  const changed = reviewBill({ ...bill, amount: "825", items: [item("Labor", "225.01"), item("Parts", "475"), item("Service call", "125")] }, baseline);
  assert.equal(changed.flags.length, 3);
  assert.match(changed.flags.join(" "), /Line items.*825\.01/);
  assert.match(changed.flags.join(" "), /labor/);
  assert.match(changed.flags.join(" "), /325 over/);
  const conflict = reviewBill({ ...bill, vendor: "Other HVAC", workOrderNumber: 12, duplicate: "Already recorded" }, target);
  assert.equal(conflict.flags.length, 3);
  assert.match(conflict.flags.join(" "), /Already recorded.*#12.*Demo HVAC/);
});

test("unknown charges and incomplete breakdowns never become zero or a fabricated total", () => {
  assert.deepEqual(reviewBill(bill, target).flags, []);
  const incomplete = { ...bill, items: [item("Labor", "175"), item("Equipment", "")] };
  assert.deepEqual(reviewBill(incomplete, { ...target, laborCents: 20000 }).flags, []);
  const bundled = { ...bill, items: [item("Parts and labor", "975")] };
  assert.deepEqual(reviewBill(bundled, { ...target, laborCents: 20000 }).flags, []);
  assert.deepEqual(reviewBill(bill, { ...target, serviceCents: 10000 }).flags, []);
  assert.deepEqual(reviewBill({ ...bill, scope: "unknown" }, target).flags, []);
  assert.match(reviewBill({ ...bill, scope: "unknown" }, { ...target, estimateCents: 82500 }).flags[0], /scope.*825/);
  assert.match(reviewBill({ ...bill, scope: "unknown" }, { ...target, serviceCents: 10000 }).flags[0], /scope.*100/);
  const blanks = { ...bill, items: [item("Repair", "825"), item(" ", "")] };
  assert.deepEqual(reviewBill(blanks, target), reviewBill({ ...bill, items: blanks.items.slice(0, 1) }, target));
  assert.match(reviewBill(blanks, target).flags[0], /Line items.*825/);
  assert.match(reviewBill(bill, { ...target, nteCents: 0 }).flags.join(" "), /975 over/);
});

test("service-only invoice and replacement quote compare against their own scopes", () => {
  const diagnostic = { ...target, serviceCents: 10000 };
  const replacement: BillRow = { ...bill, kind: "quote", amount: "10,000.00" };
  assert.deepEqual(reviewBill(replacement, { ...diagnostic, billed: true }).flags, []);
  const proposal = reviewBill(replacement, { ...diagnostic, nteCents: 50000 });
  assert.equal(proposal.flags.length, 1);
  assert.match(proposal.flags[0], /\$9,500 over/);
  const quoted = { ...diagnostic, quoteCents: 1000000 };
  const call: BillRow = { ...bill, amount: "100", scope: "service" };
  assert.deepEqual(reviewBill(call, quoted).flags, []);
  assert.match(reviewBill({ ...call, amount: "109" }, quoted).flags[0], /\$9 above the \$100/);
  assert.match(reviewBill({ ...bill, amount: "10150" }, quoted).flags[0], /\$150 above the \$10,000/);
});

test("the ledger loads only matching, current vendor prices and the latest filed quote per scope", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [client, outsider] = await db.insert(schema.organizations).values([
    { name: "One", slug: "one" }, { name: "Two", slug: "two" },
  ]).returning();
  const orgId = client.id;
  const [assigned, former] = await db.insert(schema.vendors).values([
    { orgId, name: "Demo HVAC" }, { orgId, name: "Old vendor" },
  ]).returning();
  const [job, fee] = await db.insert(schema.workOrders).values([
    { orgId, number: 57, title: "Lobby", vendorId: assigned.id, nte: 500, dispatchedAt: new Date(1000) },
    { orgId, number: 58, title: "Fee", vendorId: assigned.id, invoiceCents: 10000, invoiceAmount: 100 },
    { orgId: outsider.id, number: 57, title: "Other client" },
    { orgId, number: 59, title: "Cancelled", status: "cancelled" as const },
  ]).returning();
  const reply = (at: number, body: string, vendorId = assigned.id, workOrderId = job.id) => ({
    providerId: randomUUID(), workOrderId, orgId, vendorId, body, insight: localInsight(body),
    receivedAt: new Date(at), phone: "+12125550101",
  });
  await db.insert(schema.contractorReplies).values([
    reply(500, "Estimate $600, parts $300, labor $300."),
    reply(2000, "The $825 total includes the $125 service call, $475 for parts and $225 for labor."),
    reply(3000, "From the facilities team, Yes, I approve the $900 total."),
    reply(4000, "Estimate $299.", former.id),
    reply(5000, "Service call total $100.", assigned.id, fee.id),
  ]);
  const quote = (at: number, quoteCents: number, quoteScope: "work" | "service") => ({
    orgId, workOrderId: fee.id, filename: "invoice.pdf", storedName: "sample.pdf", size: 10, mime: "application/pdf",
    kind: "other" as const, quoteCents, quoteScope, createdAt: new Date(at),
  });
  await db.insert(schema.documents).values([
    quote(1000, 900000, "work"), quote(2000, 1000000, "work"), quote(3000, 9500, "service"),
  ]);
  const targets = await db.transaction((tx) => billTargets(orgId, tx));
  assert.equal(targets.length, 2);
  const [service, work] = targets;
  assert.equal(work.estimateCents, 82500);
  assert.equal(work.nteCents, 50000);
  assert.equal(work.partsCents, 47500);
  assert.equal(work.laborCents, 22500);
  assert.equal(work.serviceCents, 12500);
  assert.equal(service.billed, true);
  assert.equal(service.serviceCents, 10000);
  assert.equal(service.estimateCents, undefined);
  assert.equal(service.quoteCents, 1000000);
  assert.equal(service.serviceQuoteCents, 9500);
});
