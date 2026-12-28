import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { replyMatch } from "./reply-match";

test("incoming contractor messages are matched only to verified current jobs", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, users, vendors, workOrders, smsMessages, jobTechs, workOrderEvents } = schema;
  const [a, b] = await db
    .insert(organizations)
    .values([
      { name: "Bakery", slug: "bakery" },
      { name: "Church", slug: "church" },
    ])
    .returning();
  const recent = new Date(Date.now() - 60_000),
    old = new Date(Date.now() - 22 * 86400000);
  const vendor = async (orgId: string, phone: string, active = true) =>
    (await db.insert(vendors).values({ orgId, phone, name: "Service", active }).returning())[0];
  const order = async (
    orgId: string,
    number: number,
    vendorId: string | null,
    extra: Partial<typeof workOrders.$inferInsert> = {},
  ) =>
    (
      await db
        .insert(workOrders)
        .values({ orgId, number, title: "Repair", vendorId, ...extra })
        .returning()
    )[0];
  const text = (
    phone: string,
    orgId: string,
    workOrderId: string,
    vendorId: string,
    extra: Partial<typeof smsMessages.$inferInsert> = {},
  ) =>
    db
      .insert(smsMessages)
      .values({
        phone: phone.slice(1),
        orgId,
        workOrderId,
        vendorId,
        direction: "out",
        createdAt: recent,
        ...extra,
      });
  const lookup = (phone: string, body = "On my way") => replyMatch(db, phone, body);

  await t.test(
    "current assignments work without SMS history, and bad references never fall back to the sole job",
    async () => {
      const phone = "+12125550101";
      const v = await vendor(a.id, "(212) 555-0101");
      const wo = await order(a.id, 123, v.id, { status: "in_progress", vendorStatus: "accepted" });
      assert.deepEqual((await lookup(phone)).match, {
        id: wo.id,
        orgId: a.id,
        org: a.name,
        number: 123,
        title: "Repair",
        vendorId: v.id,
        vendor: v.name,
        techId: null,
      });
      for (const msg of ["WO 123", "wo#123", "#123. Done", "Work order #123, WO 123", "Arriving 3:15"])
        assert.equal((await lookup(phone, msg)).match?.id, wo.id, msg);
      for (const msg of [
        "#456",
        "WO 321",
        "#123 and #456",
        "#123 and WO 456",
        "#1234",
        "#123x",
        "#123-456",
        "#123 or 456",
        "W/O 456",
        "Job 456",
        "invoice #123",
        "#0",
        "#99999999999999",
      ])
        assert.equal((await lookup(phone, msg)).match, null, msg);
      assert.deepEqual((await lookup("2125550101", "#123")).candidates, []);
      assert.deepEqual((await lookup("+12125550999", "#123")).candidates, []);
    },
  );

  await t.test("same contractor at two clients needs a unique number, regardless of last sender", async () => {
    const phone = "+12125550102",
      va = await vendor(a.id, phone),
      vb = await vendor(b.id, phone);
    const first = await order(a.id, 501, va.id),
      second = await order(b.id, 502, vb.id);
    await text(phone, a.id, first.id, va.id);
    await text(phone, a.id, first.id, va.id);
    await text(phone, b.id, second.id, vb.id);
    const ambiguous = await lookup(phone);
    assert.equal(ambiguous.match, null);
    assert.deepEqual(
      ambiguous.candidates.map((c) => c.id),
      [first.id, second.id],
    );
    assert.equal((await lookup(phone, "WO 501")).match?.orgId, a.id);
    assert.equal((await lookup(phone, "#502")).match?.orgId, b.id);
    await order(b.id, 501, vb.id);
    assert.equal((await lookup(phone, "#501")).match, null);
    assert.equal((await lookup(phone, "WO 502")).match?.id, second.id);
  });

  await t.test("only successful recent outbound inquiries at the current phone establish a link", async () => {
    const phone = "+12125550103",
      va = await vendor(a.id, phone),
      vb = await vendor(b.id, phone);
    const quote = await order(a.id, 301, null);
    const other = await order(b.id, 302, null);
    await text(phone, a.id, quote.id, va.id, { failed: true });
    await text(phone, a.id, quote.id, va.id, { direction: "in" });
    await text(phone, a.id, quote.id, va.id, { createdAt: old });
    await text(phone, a.id, quote.id, va.id, { error: "refused" });
    await text(phone, b.id, quote.id, vb.id); // foreign work order
    await text(phone, b.id, other.id, va.id); // foreign vendor
    assert.deepEqual((await lookup(phone)).candidates, []);
    await text(phone, a.id, quote.id, va.id);
    assert.equal((await lookup(phone)).match?.id, quote.id);
    await db.insert(workOrderEvents).values({
      orgId: a.id,
      workOrderId: quote.id,
      type: "vendor",
      body: "Recalled from the vendor; their link no longer works",
    });
    assert.deepEqual((await lookup(phone)).candidates, []);
    await text(phone, b.id, other.id, vb.id);
    assert.equal((await lookup(phone, "#302")).match?.id, other.id);
    await db.update(vendors).set({ phone: "+12125550999" }).where(eq(vendors.id, vb.id));
    assert.deepEqual((await lookup(phone, "#302")).candidates, []);
  });

  await t.test(
    "a closed, reassigned or unavailable job does not silently redirect a reply to a different client",
    async () => {
      const phone = "+12125550104",
        va = await vendor(a.id, phone),
        vb = await vendor(b.id, phone);
      const replacement = await vendor(a.id, "+12125550888");
      const open = await order(b.id, 401, vb.id);
      const prior = await order(a.id, 402, replacement.id);
      await text(phone, a.id, prior.id, va.id);
      const closed = await order(a.id, 403, va.id, { status: "done" });
      await text(phone, a.id, closed.id, va.id);
      await order(a.id, 404, va.id, { status: "cancelled" });
      await order(a.id, 405, va.id, { asanaItemId: randomUUID() });
      await order(a.id, 406, va.id, { approvalStatus: "pending" });
      await order(a.id, 407, va.id, { approvalStatus: "rejected" });
      await order(a.id, 408, va.id, { status: "on_hold" });
      await order(a.id, 409, va.id, { vendorStatus: "declined" });
      const inactive = await vendor(a.id, phone, false);
      await order(a.id, 410, inactive.id);
      assert.equal((await lookup(phone)).match, null);
      for (let n = 402; n <= 410; n++) {
        const result = await lookup(phone, "#" + n);
        assert.equal(result.match, null);
        assert.deepEqual(
          result.candidates.map((c) => c.id),
          [open.id],
        );
      }
      assert.equal((await lookup(phone, "#401")).match?.id, open.id);
    },
  );

  await t.test(
    "technician records expire, stay within their tenant and stop following reassigned work",
    async () => {
      const phone = "+12125550105",
        v = await vendor(a.id, "+12125550801"),
        other = await vendor(a.id, "+12125550802");
      const job = await order(a.id, 601, v.id),
        next = await order(a.id, 602, v.id);
      const list = async (workOrderId: string, orgId = a.id, createdAt = recent) =>
        (
          await db
            .insert(jobTechs)
            .values({
              orgId,
              workOrderId,
              vendorId: v.id,
              phone: phone.slice(1),
              name: "Tech",
              token: randomUUID(),
              createdAt,
            })
            .returning()
        )[0];
      await list(job.id, b.id);
      await list(job.id, a.id, old);
      assert.deepEqual((await lookup(phone)).candidates, []);
      const tech = await list(job.id);
      assert.equal((await lookup(phone)).match?.techId, tech.id);
      await list(next.id);
      assert.equal((await lookup(phone)).match, null);
      assert.equal((await lookup(phone, "#601")).match?.techId, tech.id);
      await db.update(workOrders).set({ vendorId: other.id }).where(eq(workOrders.id, job.id));
      assert.equal((await lookup(phone, "#601")).match, null);
      assert.equal((await lookup(phone)).match, null);
      assert.equal((await lookup(phone, "#602")).match?.id, next.id);
      await db.update(workOrders).set({ dispatchedAt: new Date() }).where(eq(workOrders.id, next.id));
      assert.deepEqual((await lookup(phone)).candidates, []);
    },
  );

  await t.test("a shared account number stays in private review even with an exact reference", async () => {
    const phone = "+12125550106",
      v = await vendor(a.id, phone);
    const job = await order(a.id, 701, v.id);
    await db
      .insert(users)
      .values({ orgId: b.id, name: "Staff", phone: "212-555-0106", email: "staff@example.org", passwordHash: "" });
    const result = await lookup(phone, "#701");
    assert.equal(result.match, null);
    assert.match(result.reason, /user/);
    assert.deepEqual(
      result.candidates.map((c) => c.id),
      [job.id],
    );
  });
});
