import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { DB } from "@/db";
import type { BillRow } from "@/app/actions/invoice-upload";

test("signed invoice mail is queued once and only creates client-scoped drafts", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "invoice-mail-"));
  const env = process.env;
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const before = cache.__stewardDb;
  const pg = new PGlite();
  t.after(async () => {
    cache.__stewardDb = before;
    process.env = env;
    await pg.close();
    await rm(root, { recursive: true, force: true });
  });
  const base = "https://mail.example.test";
  const secret = Buffer.from("test webhook");
  process.env = {
    ...env, DATA_DIR: root, ANTHROPIC_API_KEY: "", RESEND_API_BASE: base, RESEND_API_KEY: "test",
    INBOUND_EMAIL_DOMAIN: "receive.test", RESEND_WEBHOOK_SECRET: "whsec_" + secret.toString("base64"),
  };
  const { schema: s } = await import("@/db");
  const db = drizzle(pg, { schema: s });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });
  const [one, two] = await db.insert(s.organizations).values([
    { slug: "one", name: "One", billsToken: "abcdef123456" },
    { slug: "two", name: "Two", billsToken: "abcdef123457" },
  ]).returning();
  const orders = await db.insert(s.workOrders).values([one, two].map((org) => ({
    orgId: org.id, number: 57, title: "Lobby AC repair", status: "in_progress" as const,
  }))).returning();

  const after: (() => Promise<void>)[] = [];
  const server = createRequire(import.meta.url)("next/server");
  t.mock.method(server, "after", (fn: () => Promise<void>) => { after.push(fn); });
  const { POST } = await import("@/app/integrations/resend/inbound/route");
  const { waitingFiles, waitingCount } = await import("./inbound");
  const { storedFiles } = await import("./uploads");
  const { readWaitingInvoice, processWaitingInvoices } = await import("./invoice-intake");
  const address = "bills-" + one.billsToken + "@receive.test";
  const mail = { to: [address], cc: [] as string[], received_for: ["office@example.test", address], subject: "Fwd: WO #57", from: "Office <office@example.test>" };
  let fail = true;
  const network = t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === base + "/emails/receiving/received-123") return Response.json(mail);
    if (url === base + "/emails/receiving/received-123/attachments") return Response.json({ data: [
      { id: "pdf", filename: "bill.pdf", content_type: "application/pdf", download_url: base + "/download" },
      { id: "logo", filename: "logo.png", content_type: "image/png", size: 3800, content_disposition: "inline" },
    ] });
    assert.equal(url, base + "/download");
    return fail ? new Response(null, { status: 503 }) : new Response("%PDF-1.7");
  });
  const deliver = (signed = true) => {
    const body = JSON.stringify({ type: "email.received", data: { email_id: "received-123" } });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sig = createHmac("sha256", secret).update("msg1." + timestamp + "." + body).digest("base64");
    return POST(new Request("https://app.example.test/integrations/resend/inbound", {
      method: "POST", body, headers: { "svix-id": "msg1", "svix-timestamp": timestamp, "svix-signature": signed ? "v1," + sig : "" },
    }));
  };
  assert.equal((await deliver(false)).status, 403);
  assert.equal(network.mock.callCount(), 0);
  mail.to = [address + ".wrong.test"];
  mail.received_for = ["office@example.test"];
  assert.equal((await (await deliver()).json()).kept, 0);
  mail.to = [address];
  mail.received_for.push(address);
  mail.cc = ["events-abcdef123456@receive.test"];
  assert.equal((await (await deliver()).json()).kept, 0);
  mail.cc = ["bills-" + two.billsToken + "@receive.test"];
  assert.equal((await (await deliver()).json()).kept, 0);
  mail.cc = [];
  assert.equal((await deliver()).status, 500);
  assert.equal(after.length, 0);
  const {invoiceActivity}=await import("./invoice-activity");
  const activity=()=>invoiceActivity(one.id,"America/Chicago");
  assert.equal((await activity()).entries[0].status,"Failed");
  assert.equal((await activity()).entries[0].retry,"email");
  assert.deepEqual((await invoiceActivity(two.id,"America/Chicago")).entries,[]);
  fail = false;
  const deliveries = await Promise.all([deliver(), deliver()]);
  assert.deepEqual(deliveries.map(r => r.status), [200, 200]);
  assert.equal(after.length, 1);
  assert.equal(await waitingCount(one.id), 1);
  assert.equal(await waitingCount(two.id), 0);
  assert.equal((await storedFiles(one.id)).length, 1);
  assert.equal(await db.$count(s.billDrafts), 0);
  const [f] = await waitingFiles(one.id);
  assert.equal(f.fromEmail, "office@example.test");
  assert.ok("error" in await readWaitingInvoice(two.id, f.id));
  assert.equal((await activity()).entries[0].status,"Received");
  await after[0]();
  assert.equal((await activity()).entries[0].status,"Needs manual entry");
  assert.equal(await waitingCount(one.id), 0);
  assert.equal(await db.$count(s.billDrafts), 1);
  const [draft] = await db.select().from(s.billDrafts);
  assert.equal(draft.row.attachTo, orders[0].id);
  assert.equal(draft.row.subject, mail.subject);
  assert.equal(draft.orgId, one.id);
  assert.equal(draft.inboundId, f.id);
  const row = { ...draft.row, amount: "100.00" } as BillRow;
  await db.update(s.billDrafts).set({ row }).where(eq(s.billDrafts.id, draft.id));
  await processWaitingInvoices();
  const saved = await readWaitingInvoice(one.id, f.id);
  assert.ok("rows" in saved);
  assert.equal(saved.rows[0].amount, "100.00");
  assert.equal(saved.rows[0].draftId, draft.id);

  const [retry, discarded] = await db.insert(s.inboundFiles).values(["retry", "discarded"].map((attachmentId) => ({
    orgId: one.id, emailId: "received-123", attachmentId, storedName: f.storedName, filename: f.filename,
  }))).returning();
  const read = async () => ({ storedName: f.storedName, filename: f.filename, message: null, rows: [row, row] });
  // A manual review cannot start a second read or restore a discarded file.
  const losingRead = await readWaitingInvoice(one.id, discarded.id, async () => {
    assert.ok("error" in await readWaitingInvoice(one.id, discarded.id, read));
    await db.update(s.inboundFiles).set({ status: "discarded" }).where(eq(s.inboundFiles.id, discarded.id));
    return read();
  });
  assert.ok("error" in losingRead);
  assert.equal(await db.$count(s.billDrafts), 1);
  await readWaitingInvoice(one.id,retry.id,async()=>{
    assert.equal((await activity()).entries.find(r=>r.id===retry.id)?.status,"Processing");
    throw Error("interrupted");
  });
  assert.equal((await activity()).entries.find(r=>r.id===retry.id)?.retry,"file");
  await db.update(s.inboundFiles).set({ readingAt: new Date(0) }).where(eq(s.inboundFiles.id, retry.id));
  await processWaitingInvoices(read);
  await processWaitingInvoices(read);
  assert.equal((await activity()).entries.find(r=>r.id===retry.id)?.status,"Ready for review");
  assert.match((await activity()).entries.find(r=>r.id===retry.id)?.detail??"",/0 of 2/);
  assert.equal(await db.$count(s.billDrafts), 3);
  assert.equal(await db.$count(s.billDrafts, eq(s.billDrafts.inboundId, retry.id)), 2);
  assert.equal(await db.$count(s.documents), 0);
  assert.deepEqual(await db.select().from(s.workOrders), orders);
});
