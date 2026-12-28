import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { facilitiesMatch } from "./facilities-match";

test("facilities confirmations require a recent approved request to the current reporter", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const { organizations, ownerBinding, ownerRecords, users, workOrders: w, smsMessages: sms } = schema;
  const [home, site] = await db
    .insert(organizations)
    .values([
      { name: "Home", slug: "home" },
      { name: "Church", slug: "church" },
    ])
    .returning();
  const phone = "+12125550111";
  const sent = new Date(Date.now() - 60_000);
  const consent = new Date(+sent - 60_000);
  const [owner, staff] = await db
    .insert(users)
    .values([
      {
        name: "Owner",
        orgId: home.id,
        email: "owner@example.test",
        role: "admin",
        siteAdmin: true,
        passwordHash: "",
      },
      {
        name: "Staff",
        orgId: site.id,
        email: "manager@example.test",
        phone: "(212) 555-0111",
        smsConsentAt: consent,
        passwordHash: "",
      },
    ])
    .returning();
  await db.insert(ownerBinding).values({ orgId: home.id, ownerId: owner.id });
  const [order] = await db
    .insert(w)
    .values({
      orgId: site.id,
      title: "AC",
      number: 56,
      createdById: staff.id,
    })
    .returning();
  const original =
    "Work order #56. The contractor reports completion. Can you confirm the issue is resolved or describe what is still wrong?";
  const query = (body = "Just verified the work is complete", at?: Date) =>
    facilitiesMatch(db, phone, body, at);
  async function request(
    work = order,
    {
      role = "facilities",
      at = sent,
      body = original,
      userId = work.createdById,
      approved = true,
      accepted = true,
      extra = {},
      recipient = phone,
      ownerId = owner.id,
    }: {
      role?: string;
      at?: Date;
      body?: string;
      userId?: string | null;
      approved?: boolean;
      accepted?: boolean;
      extra?: Partial<typeof sms.$inferInsert>;
      recipient?: string;
      ownerId?: string;
    } = {},
  ) {
    const route = { role, channel: "sms", userId, vendorId: null, recipient };
    const copy = { route, body, text: work.title + ": " + body + " Reply STOP to opt out." };
    const history = [
      ...(accepted ? [{ note: "Accepted by provider", at: at.toISOString(), copy }] : []),
      ...(approved ? [{ note: "Approved for sending", at: at.toISOString(), copy }] : []),
    ];
    await db
      .insert(ownerRecords)
      .values({ ownerId, orgId: home.id, key: "ops:" + work.id, content: { history } });
    await db.insert(sms).values({
      orgId: work.orgId,
      workOrderId: work.id,
      userId,
      direction: "out",
      phone: phone.slice(1),
      body: copy.text,
      createdAt: at,
      ...extra,
    });
  }
  async function clear() {
    await db.delete(sms);
    await db.delete(ownerRecords);
  }
  t.beforeEach(clear);
  await t.test(
    "recognizes the original confirmation and owner-edited wording, only after the send",
    async () => {
      for (const body of [
        original,
        "The technician reports the repair is complete. Can you confirm the AC is cooling normally now?",
        "Please check if the cooler is working again.",
        "¿Pueden confirmar que ya funciona?",
      ]) {
        await clear();
        await request(order, { body });
        assert.deepEqual((await query()).match, {
          id: order.id,
          orgId: site.id,
          org: site.name,
          title: order.title,
          userId: staff.id,
          name: staff.name,
          number: 56,
        });
        assert.deepEqual((await query(undefined, new Date(+sent - 1))).candidates, []);
        assert.equal((await query("WO #81. Just verified")).match, null);
        assert.equal((await query("WO #56 or #81. Verified")).match, null);
        assert.equal((await query("WO #56. Just verified")).match?.id, order.id);
      }
    },
  );
  await t.test(
    "failed, unapproved, wrong-role and unrelated texts cannot establish a facilities match",
    async () => {
      for (const option of [
        { approved: false },
        { accepted: false },
        { role: "vendor" },
        { ownerId: staff.id },
        { body: "Can you confirm the proposed time?" },
        { recipient: "+12125550112" },
        { body: "Are you working tomorrow?" },
        { body: "Work order #81. Can you confirm the issue is resolved?" },
        { body: "The AC is fixed. Can you confirm the price?" },
        { at: new Date(+sent - 22 * 86400000) },
        { at: new Date(+sent + 120_000) },
        { extra: { orgId: home.id } },
        { extra: { failed: true } },
        { extra: { userId: null } },
        { extra: { error: "Unknown" } },
        { extra: { body: "Can you check if this is fixed?" } },
      ]) {
        await clear();
        await request(order, option);
        assert.deepEqual((await query()).candidates, [], JSON.stringify(option));
      }
    },
  );
  await t.test(
    "invalidates the connection after consent, assignment, status or account changes",
    async () => {
      await request();
      for (const change of [
        { phone: "+12125550112" },
        { active: false },
        { smsConsentAt: null },
        { smsConsentAt: new Date() },
      ]) {
        await db.update(users).set(change).where(eq(users.id, staff.id));
        assert.deepEqual((await query()).candidates, []);
        await db
          .update(users)
          .set({ phone, active: true, smsConsentAt: consent })
          .where(eq(users.id, staff.id));
      }
      for (const change of [
        { status: "done" },
        { status: "on_hold" },
        { approvalStatus: "pending" },
        { dispatchedAt: new Date() },
        { createdById: owner.id },
      ] as const) {
        await db.update(w).set(change).where(eq(w.id, order.id));
        assert.deepEqual((await query()).candidates, []);
        await db
          .update(w)
          .set({
            status: "open",
            approvalStatus: "approved",
            dispatchedAt: null,
            createdById: staff.id,
          })
          .where(eq(w.id, order.id));
      }
      await db.update(users).set({ phone }).where(eq(users.id, owner.id));
      assert.equal((await query()).match, null);
      assert.equal((await query()).candidates.length, 1);
      await db.update(users).set({ phone: null }).where(eq(users.id, owner.id));
    },
  );
  await t.test("keeps cross-client mentions private and rechecks public consent", async () => {
    await request();
    const [visitor] = await db
      .insert(w)
      .values({
        orgId: home.id,
        title: "Front desk",
        number: 90,
        source: "public",
        reporterName: "Lisa",
        reporterContact: phone,
        reporterSmsConsent: true,
      })
      .returning();
    await request(visitor, { body: "Work order #90. Can you verify this is fixed?" });
    assert.equal((await query()).match, null);
    assert.equal((await query()).candidates.length, 2);
    assert.equal((await query("#56 confirmed")).match?.id, order.id);
    assert.equal((await query("#90 confirmed")).match, null); // also a staff member elsewhere
    await db.update(users).set({ phone: null }).where(eq(users.id, staff.id));
    assert.equal((await query()).match, null); // stale staff request
    assert.equal((await query("#90 confirmed")).match?.name, "Lisa");
    await db.update(w).set({ reporterSmsConsent: false }).where(eq(w.id, visitor.id));
    assert.deepEqual((await query()).candidates, []);
  });
});
