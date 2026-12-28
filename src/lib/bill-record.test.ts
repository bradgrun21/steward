import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { DB } from "@/db";
import type { BillRow } from "@/app/actions/invoice-upload";
import type { BillReading } from "./invoice-reader";
import type { Session } from "./auth";

test("invoice approvals preserve evidence, charge scope, and the original bill", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "steward-invoice-"));
  const env = process.env;
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const previous = cache.__stewardDb;
  const pg = new PGlite();
  t.after(async () => {
    cache.__stewardDb = previous;
    process.env = env;
    await pg.close();
    await rm(dir, { recursive: true, force: true });
  });
  process.env = { ...env, DATA_DIR: dir, ANTHROPIC_API_KEY: "simulated" };
  const { schema: s } = await import("@/db");
  const db = drizzle(pg, { schema: s });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });
  const { saveDocumentBuffer } = await import("./uploads");
  const { recordBill } = await import("./bill-record");
  const { readWaitingInvoice } = await import("./invoice-intake");
  const { billTargets, listInvoices } = await import("./invoices");
  const { reviewBill } = await import("./bill-review");
  const { localInsight } = await import("./reply-insight");
  const [org, other] = await db.insert(s.organizations).values([
    { name: "Demo", slug: "demo" }, { name: "Other", slug: "other" },
  ]).returning();
  const [user] = await db.insert(s.users).values({
    orgId: org.id, role: "admin", name: "Test", email: "test@example.test", passwordHash: "",
  }).returning();
  const session: Session = { user: { ...user, role: "admin" }, org, siteAdmin: false, home: null, hidden: [] };
  const [vendor] = await db.insert(s.vendors).values({ orgId: org.id, name: "Test HVAC", trades: ["HVAC"] }).returning();
  const [service, repair, noCost] = await db.insert(s.workOrders).values([57, 58, 59].map(number => ({
    number, orgId: org.id, vendorId: vendor.id, title: "Lobby AC", nte: number === 59 ? null : 500,
    status: "in_progress" as const, source: "staff" as const,
  }))).returning();
  await db.insert(s.contractorReplies).values([service, repair].map((wo, i) => {
    const body = i ? "My estimate is $825 total to replace it." : "Service call is $100.";
    return { providerId: randomUUID(), phone: "+12125550101", orgId: org.id, workOrderId: wo.id,
      vendorId: vendor.id, body, insight: localInsight(body) };
  }));
  const sample = (total: number, kind: "invoice" | "quote", scope: "service" | "work", invoiceNumber: string): BillReading => ({
    kind, scope, total, invoiceNumber, invoiceDate: "2026-12-28", vendor: "Test HVAC", workOrderNumber: null,
    description: scope === "service" ? "Service call" : "Replace AC", trade: "HVAC",
    lineItems: [{ description: "Service", unitPrice: total, amount: total, quantity: 1, detail: null, unit: null }],
    vendorAddress: null, vendorPhone: null, vendorEmail: null, unsure: [],
  });
  let readings: BillReading[] = [];
  t.mock.method(globalThis, "fetch", async (_req: unknown, init?: RequestInit) => {
    assert.match(String(init?.body), /workOrderNumber/);
    return Response.json({ id: "fake", type: "message", role: "assistant", stop_reason: "end_turn",
      usage: { input_tokens: 25, output_tokens: 30 },
      content: [{ type: "text", text: JSON.stringify({ invoices: readings }) }] });
  });
  const arrive = async (number: number, ...documents: BillReading[]) => {
    readings = documents;
    const file = await saveDocumentBuffer(org.id, Buffer.from("%PDF-test"), "bill.pdf");
    const [source] = await db.insert(s.inboundFiles).values({
      orgId: org.id, emailId: randomUUID(), attachmentId: randomUUID(), storedName: file.storedName,
      filename: file.filename, subject: "Fwd: WO #" + number,
    }).returning();
    const parsed = await readWaitingInvoice(org.id, source.id);
    assert.ok("rows" in parsed);
    assert.equal(parsed.rows.length, documents.length, parsed.message ?? "");
    return parsed.rows.map(row => ({ row, storedName: parsed.storedName }));
  };
  const form = async ({row, storedName}: {row: BillRow & {draftId?: string}; storedName: string}) => {
    const fd = new FormData();
    for (const [key, value] of Object.entries(row)) if (typeof value === "string") fd.set(key, value);
    fd.set("storedName", storedName);
    fd.set("items", JSON.stringify(row.items));
    fd.set("approved", "1");
    const target = (await billTargets(org.id, db)).find(t => t.id === row.attachTo);
    fd.set("reviewFlags", JSON.stringify(reviewBill(row, target).flags));
    return fd;
  };
  const get = async (id: string) => (await db.select().from(s.workOrders).where(eq(s.workOrders.id, id)))[0];

  await t.test("one file, $100 visit and separate $10,000 proposal", async () => {
    const [call, replacement] = await arrive(57, sample(100,"invoice","service","V1"), sample(10000,"quote","work","Q1"));
    assert.equal(call.row.attachTo, service.id);
    assert.equal(replacement.row.attachTo, service.id);
    assert.equal(await db.$count(s.documents), 0);
    assert.deepEqual(await get(service.id), service);
    const fee = await form(call);
    assert.equal(fee.get("reviewFlags"), "[]");
    fee.delete("approved");
    assert.ok("error" in await recordBill(session, fee));
    fee.set("approved", "1");
    assert.ok("error" in await recordBill({ ...session, org: other }, fee));
    const results = await Promise.all([recordBill(session, fee), recordBill(session, fee)]);
    assert.equal(results.filter(r => "id" in r).length, 1);
    const before = await get(service.id);
    assert.equal(before.invoiceCents, 10000);
    assert.equal(before.status, "in_progress");
    const quote = await form(replacement);
    assert.match(String(quote.get("reviewFlags")), /9,500 over/);
    assert.doesNotMatch(String(quote.get("reviewFlags")), /9,900/);
    assert.ok("error" in await recordBill(session, quote));
    quote.set("reviewReason","Replacement pricing only");
    assert.ok("id" in await recordBill(session, quote));
    assert.deepEqual(await get(service.id), before);
    const target = (await billTargets(org.id, db)).find(t => t.id === service.id)!;
    assert.equal(target.quoteCents, 1000000);
    assert.equal((await listInvoices(org.id,false))[0].amount,100);
    assert.equal(await db.$count(s.invoiceLines),1);
    assert.equal(await db.$count(s.documents),2);
    assert.equal(await db.$count(s.billDrafts),0);
  });
  await t.test("stale checks, price increase, explicit exception, and duplicate prevention", async () => {
    const [bill] = await arrive(58,sample(975,"invoice","work","R1"));
    const fd = await form(bill);
    assert.match(String(fd.get("reviewFlags")),/150 above/);
    assert.ok("error" in await recordBill(session,fd));
    fd.set("reviewReason","Expanded scope confirmed");
    await db.update(s.workOrders).set({nte:600}).where(eq(s.workOrders.id,repair.id));
    assert.ok("error" in await recordBill(session,fd));
    assert.equal((await get(repair.id)).invoiceAmount,null);
    const latest = await form(bill);
    latest.set("reviewReason","Expanded scope confirmed");
    assert.ok("id" in await recordBill(session,latest));
    const [event] = await db.select().from(s.workOrderEvents).where(eq(s.workOrderEvents.workOrderId,repair.id));
    assert.match(event.body ?? "",/Expanded scope confirmed/);
    assert.match(event.body ?? "",/150 above/);
    const [notice] = await db.select().from(s.suggestions).where(eq(s.suggestions.workOrderId, repair.id));
    assert.equal(notice.status, "dismissed");
    assert.equal(notice.resolvedById, user.id);
    const [duplicate] = await arrive(58,sample(980,"invoice","work","R1"));
    assert.match(String(duplicate.row.duplicate),/#58/);
    const repeat = await form(duplicate);
    repeat.set("attachTo",repair.id);
    assert.ok("error" in await recordBill(session,repeat));
    assert.equal((await get(repair.id)).invoiceCents,97500);
  });
  await t.test("no prior cost permits review without inventing a discrepancy", async () => {
    const [bill] = await arrive(59,sample(399.21,"invoice","work","X99"));
    const fd = await form(bill);
    assert.equal(fd.get("reviewFlags"),"[]");
    assert.ok("id" in await recordBill(session,fd));
    assert.equal((await get(noCost.id)).invoiceCents,39921);
    assert.equal(await db.$count(s.workOrders),3);
  });
  await t.test("a separately forwarded duplicate is flagged even before posting", async () => {
    const [first] = await arrive(59, sample(102, "invoice", "work", "P-2"));
    assert.equal(first.row.duplicate, null);
    const [copy] = await arrive(59, sample(102, "invoice", "work", "P-2"));
    assert.match(copy.row.duplicate ?? "", /Another draft/);
    const { refreshBillRows } = await import("./bill-extraction");
    const [both] = await refreshBillRows(org.id, [first.row], db, [first.row.draftId!]);
    assert.match(both.duplicate ?? "", /Another draft/);
  });
});
