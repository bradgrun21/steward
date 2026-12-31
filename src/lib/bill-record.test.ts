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
    const file = await saveDocumentBuffer(org.id, Buffer.from("%PDF-test"+JSON.stringify(documents)), "bill.pdf");
    const [source] = await db.insert(s.inboundFiles).values({
      orgId: org.id, emailId: randomUUID(), attachmentId: randomUUID(), storedName: file.storedName,
      filename: file.filename, subject: number ? "Fwd: WO #" + number : "Forwarded invoice",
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
    fd.set("accounting","no");
    fd.set("revision","0");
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
    const { invoiceActivity } = await import("./invoice-activity");
    const activity = () => invoiceActivity(org.id, org.timezone);
    const partial = (await activity()).entries[0];
    assert.equal(partial.status, "Ready for review");
    assert.match(partial.detail, /1 of 2 reviewed/);
    const quote = await form(replacement);
    quote.delete("accounting");
    assert.match(String(quote.get("reviewFlags")), /9,500 over/);
    assert.doesNotMatch(String(quote.get("reviewFlags")), /9,900/);
    assert.ok("error" in await recordBill(session, quote));
    quote.set("reviewReason","Replacement pricing only");
    assert.ok("id" in await recordBill(session, quote));
    assert.equal((await activity()).entries[0].status, "Reviewed");
    assert.deepEqual(await get(service.id), before);
    const target = (await billTargets(org.id, db)).find(t => t.id === service.id)!;
    assert.equal(target.quoteCents, 1000000);
    assert.equal((await listInvoices(org.id,false))[0].amount,100);
    assert.equal(await db.$count(s.invoiceLines),1);
    assert.equal(await db.$count(s.documents),2);
    assert.equal(await db.$count(s.billDrafts),0);
  });
  await t.test("a stand-alone quote stays out of invoices and is labeled as filed", async () => {
    const [proposal] = await arrive(57, sample(500, "quote", "work", "Q2"));
    const quote = await form(proposal);
    quote.delete("accounting");
    quote.set("reviewReason", "Estimate only");
    assert.ok("id" in await recordBill(session, quote));
    const { invoiceActivity } = await import("./invoice-activity");
    const activity = await invoiceActivity(org.id, org.timezone);
    assert.equal(activity.entries[0].status, "Quote filed");
    assert.equal((await listInvoices(org.id, false))[0].amount, 100);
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
  const [site,otherSite] = await db.insert(s.locations).values(["Mission Campus","Edinburg"].map(name=>({orgId:org.id,name}))).returning();
  const [outside,lobby] = await db.insert(s.locations).values(["Outside","Lobby"].map(name=>({orgId:org.id,name,parentId:site.id}))).returning();
  const { saveDraft, dismissDraft }=await import("./invoice-draft");
  const { restoreChoices, billLocation, duplicateEvidence }=await import("./bill-decisions");
  const { prepareExport, previewKey, recentDownloads, confirmExport, changeAccounting, invoiceKey, statusOf }=await import("./invoice-export");
  const { readFilter, filterInvoices }=await import("./invoice-filter");
  const { refreshBillRows }=await import("./bill-extraction");
  const { parseCsv }=await import("./csv");
  const create=async(n:string,amount:number,rooms:string[]=[outside.id])=>{
    const [bill]=await arrive(0,sample(amount,"invoice","work",n));
    bill.row.attachTo="";
    bill.row.items[0].roomIds=rooms;
    bill.row.newOrder=true;
    const fd=await form(bill);
    fd.set("newOrder","1");
    return {bill,fd};
  };
  const expectSaved=async(fd:FormData)=>{
    const result=await recordBill(session,fd);
    assert.ok("id" in result,JSON.stringify(result));
    return result.id;
  };
  await t.test("location inference uses distinct people-selected rooms, equipment fallback and no guesses on conflict",()=>{
    const item={description:"Labor",roomIds:[outside.id],amount:"25"};
    const places=new Map([["ac",otherSite.id]]);
    assert.equal(billLocation([item,item,{description:"Tax"}],places).suggested,outside.id);
    assert.equal(billLocation([{description:"AC",assetId:"ac"}],places).suggested,otherSite.id);
    assert.equal(billLocation([{...item,assetId:"ac"}],places).ambiguous,true);
    assert.equal(billLocation([{...item,roomIds:[outside.id,lobby.id]}],places).ambiguous,true);
  });
  await t.test("reopening keeps order, override and accounting, rejects stale writes and never auto-approves",async()=>{
    const {bill,fd}=await create("D-21",221.55);
    const id=bill.row.draftId!;
    const changes={...bill.row,locationOverride:lobby.id,accounting:"yes" as const};
    const saved=await saveDraft(org.id,id,changes,0);
    assert.ok("revision" in saved);
    assert.ok("error" in await saveDraft(org.id,id,{...changes,accounting:"no"},0));
    assert.ok("error" in await saveDraft(other.id,id,changes,1));
    const [draft]=await db.select().from(s.billDrafts).where(eq(s.billDrafts.id,id));
    assert.deepEqual(restoreChoices(draft.row as unknown as BillRow),{newOrder:true,locationOverride:lobby.id,accounting:"yes"});
    assert.ok("error" in await recordBill(session,fd));
    fd.set("revision","1");
    fd.set("locationOverride",lobby.id);
    fd.set("accounting","yes");
    const key=await expectSaved(fd);
    assert.equal((await get(key)).locationId,lobby.id);
    assert.equal((await get(key)).invoiceExportedAt,null);
    assert.ok(!(await listInvoices(org.id,true)).some(r=>r.id===key));
    const [line]=await db.select().from(s.invoiceLines).where(eq(s.invoiceLines.workOrderId,key));
    assert.deepEqual(line.roomIds,[outside.id]);
    assert.equal(statusOf((await listInvoices(org.id,false)).find(r=>r.id===key)!),"Already in accounting");
  });
  await t.test("existing order honors accounting and preserves its location",async()=>{
    const [wo]=await db.insert(s.workOrders).values({orgId:org.id,number:500,vendorId:vendor.id,title:"Plumbing",locationId:lobby.id}).returning();
    const [bill]=await arrive(500,sample(114.22,"invoice","work","E1"));
    bill.row.items[0].roomIds=[outside.id];
    const fd=await form(bill);
    fd.delete("accounting");
    assert.ok("error" in await recordBill(session,fd));
    fd.set("accounting","yes");
    assert.equal(await expectSaved(fd),wo.id);
    assert.equal((await get(wo.id)).locationId,lobby.id);
    assert.ok(!(await listInvoices(org.id,true)).some(r=>r.id===wo.id));
  });
  await t.test("multi-location invoices require a decision, stay one invoice, and reject another client's location",async()=>{
    const {fd}=await create("MULTI",111.05,[outside.id,otherSite.id]);
    assert.ok("error" in await recordBill(session,fd));
    const [foreign]=await db.insert(s.locations).values({orgId:other.id,name:"Foreign"}).returning();
    fd.set("locationOverride",foreign.id);
    assert.ok("error" in await recordBill(session,fd));
    fd.set("locationOverride","multiple");
    const id=await expectSaved(fd);
    const rows=(await listInvoices(org.id,true)).filter(r=>r.id===id);
    assert.equal(rows.length,1);
    assert.equal(rows[0].location,"Multiple locations");
    assert.equal(rows[0].amount,111.05);
  });
  await t.test("filtered CSV carries locations, requires explicit answers, and never marks a later invoice",async()=>{
    const {fd}=await create("CSV-1",270.07);
    fd.delete("accounting");
    assert.ok("error" in await recordBill(session,fd));
    fd.set("accounting","unsure");
    assert.ok("error" in await recordBill(session,fd));
    fd.set("accounting","no");
    const id=await expectSaved(fd);
    const id2=await expectSaved((await create("CSV-2",88.01)).fd);
    const filter=readFilter({vendor:"Test HVAC",sort:"amount"});
    const rows=filterInvoices(await listInvoices(org.id,true),filter);
    const key=previewKey(rows);
    const batch=await prepareExport(session,filter,key,"https://example.test");
    assert.ok(batch.csv && batch.id);
    const [receipt] = await recentDownloads(session);
    assert.equal(receipt.id, batch.id);
    assert.equal(receipt.count, rows.length);
    assert.deepEqual(await recentDownloads({ ...session, org: other }), []);
    assert.deepEqual(await recentDownloads({ ...session, user: { ...session.user, id: randomUUID() } }), []);
    const csv=parseCsv(batch.csv);
    assert.ok(csv.some(row=>row[0]==="CSV-1" && row[3]==="270.07" && row[6]==="Mission Campus › Outside"));
    assert.ok(!csv.some(row=>row[0]==="D-21" || row[0]==="E1"));
    assert.equal((await get(id)).invoiceExportedAt,null);
    const later=await expectSaved((await create("CSV-3",45.01)).fd);
    assert.ok("error" in await prepareExport(session,filter,key,"https://example.test"));
    await db.update(s.workOrders).set({invoiceCents:35}).where(eq(s.workOrders.id,id2));
    assert.ok("error" in await confirmExport({...session,org:other},batch.id));
    assert.ok("error" in await confirmExport({...session,user:{...session.user,id:randomUUID()}},batch.id));
    assert.ok("ok" in await confirmExport(session,batch.id));
    assert.deepEqual(await recentDownloads(session), []);
    assert.ok((await get(id)).invoiceExportedAt);
    assert.equal((await get(id2)).invoiceExportedAt,null);
    assert.equal((await get(id2)).invoiceAccounting,null);
    assert.equal((await get(later)).invoiceExportedAt,null);
    assert.ok("ok" in await confirmExport(session,batch.id));
    assert.deepEqual((await listInvoices(org.id,true)).map(r=>r.id),[later]);
    const [review]=await listInvoices(org.id,"review");
    assert.equal(review.id,id2);
    assert.ok("ok" in await changeAccounting(session,id2,invoiceKey(review),"yes"));
    assert.ok("error" in await changeAccounting(session,id2,invoiceKey(review),"no"));
  });
  await t.test("use existing preserves the remaining copy when the other draft has changed or disappeared", async () => {
    const { bill: a } = await create("DUPE-1", 229.22);
    const { bill: b } = await create("DUPE-1", 229.22);
    const keep = { id: a.row.draftId!, evidence: duplicateEvidence(b.row) };
    const id = b.row.draftId!;
    assert.ok("revision" in await saveDraft(org.id, keep.id, { ...a.row, amount: "305" }, 0));
    assert.equal(await dismissDraft(org.id, id, 0, keep), false);
    assert.equal(await dismissDraft(org.id, keep.id, 1), a.storedName);
    assert.equal(await dismissDraft(org.id, id, 0, keep), false);
    assert.equal(await db.$count(s.billDrafts, eq(s.billDrafts.id, id)), 1);
    const { bill: c } = await create("DUPE-1", 229.22);
    assert.equal(await dismissDraft(org.id, c.row.draftId!, 0, { id, evidence: duplicateEvidence(c.row) }), c.storedName);
    assert.equal(await db.$count(s.billDrafts, eq(s.billDrafts.id, id)), 1);
  });
  await t.test("no-number duplicates compare against drafts and recorded bills and require an explicit, current decision",async()=>{
    const a=await create("",342.08);
    const b=await create("",342.08);
    const [same]=await refreshBillRows(org.id,[{...b.bill.row,fingerprint:"different bytes"}],db,[b.bill.row.draftId!]);
    assert.match(same.duplicate??"",/vendor, date and amount/);
    assert.equal(same.matches?.[0].id,a.bill.row.draftId);
    assert.match(b.bill.row.duplicate??"",/file contents/);
    b.fd.set("reviewReason","Different sites");
    assert.ok("error" in await recordBill(session,b.fd));
    b.fd.set("keepBoth","1");
    b.fd.set("duplicateEvidence",duplicateEvidence(b.bill.row));
    const id=await expectSaved(b.fd);
    const [again]=await refreshBillRows(org.id,[a.bill.row],db,[a.bill.row.draftId!]);
    assert.equal(again.matches?.[0].id,id);
    assert.ok("error" in await recordBill(session,a.fd));
    assert.equal((await refreshBillRows(other.id,[a.bill.row],db))[0].duplicate,null);
  });
});
