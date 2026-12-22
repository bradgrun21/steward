import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema, type DB } from "@/db";
import { claimDelivery, deliveryStates, finishDelivery, readEmailEdits, writeEmailEdit } from "./scheduled-store";

test("scheduled email edits and delivery claims in Postgres", async t => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const cache = globalThis as typeof globalThis & { __stewardDb?: Promise<DB> };
  const previous = cache.__stewardDb;
  t.after(async () => {
    cache.__stewardDb = previous;
    await client.close();
  });
  cache.__stewardDb = Promise.resolve(db);
  await migrate(db, { migrationsFolder: "drizzle" });
  const [a, b] = await db.insert(schema.organizations).values([
    { name: "One", slug: "one" }, { name: "Two", slug: "two" },
  ]).returning();
  const [admin, colleague, other] = await db.insert(schema.users).values([a, a, b].map((org, i) => ({
    orgId: org.id, name: "Admin", role: "admin" as const, email: i + "@example.org", passwordHash: "",
  }))).returning();
  const day = "2026-12-28";

  await t.test("creation, updates and resets compare both fields in the correct organization", async () => {
    const id = "a".repeat(64);
    const initial = { subject: "Reminder", text: "Report to reception.\nBring ID." };
    const subjectEdit = { ...initial, subject: "Check in first" };
    const bodyEdit = { ...subjectEdit, text: "Meet the team in the lobby." };
    assert.ok(await writeEmailEdit(a.id, admin.id, id, day, null, null));
    assert.ok(await writeEmailEdit(a.id, admin.id, id, day, null, initial));
    assert.equal(await writeEmailEdit(a.id, admin.id, id, day, null, bodyEdit), false);
    assert.equal(await writeEmailEdit(a.id, admin.id, id, day, null, null), false);
    assert.deepEqual(await readEmailEdits(a.id, []), new Map());
    assert.deepEqual(await readEmailEdits(a.id, ["other"]), new Map());
    assert.deepEqual(await readEmailEdits(b.id, [id]), new Map());
    assert.ok(await writeEmailEdit(b.id, other.id, id, day, null, initial));

    assert.ok(await writeEmailEdit(a.id, colleague.id, id, day, initial, subjectEdit));
    assert.equal(await writeEmailEdit(a.id, admin.id, id, day, initial, null), false);
    assert.ok(await writeEmailEdit(a.id, colleague.id, id, day, subjectEdit, bodyEdit));
    assert.equal(await writeEmailEdit(a.id, admin.id, id, day, subjectEdit, initial), false);
    const stored = (await db.select().from(schema.scheduledEmailEdits)).find(row => row.orgId === a.id);
    assert.equal(stored?.editorId, colleague.id);
    assert.equal(stored?.day, day);
    assert.deepEqual(await readEmailEdits(a.id, [id]), new Map([[id, bodyEdit]]));
    assert.ok(await writeEmailEdit(a.id, admin.id, id, day, bodyEdit, null));
    assert.equal(await writeEmailEdit(a.id, colleague.id, id, day, bodyEdit, initial), false);
    assert.deepEqual(await readEmailEdits(a.id, [id]), new Map());
    assert.deepEqual(await readEmailEdits(b.id, [id]), new Map([[id, initial]]));
  });

  await t.test("only one claimant can send, and only a definite failure allows a retry", async () => {
    const sms = "b".repeat(64), email = "c".repeat(64);
    const attempts = await Promise.all(Array.from({ length: 5 }, () => claimDelivery(a.id, sms, day)));
    assert.equal(attempts.filter(Boolean).length, 1);
    assert.ok(await claimDelivery(a.id, email, day));
    assert.ok(await claimDelivery(b.id, sms, day));
    assert.deepEqual(await deliveryStates(a.id, []), new Map());
    assert.deepEqual(await deliveryStates(a.id, [sms]), new Map([[sms, "sending"]]));

    await finishDelivery(a.id, sms, "failed");
    assert.deepEqual(await deliveryStates(a.id, [sms]), new Map());
    assert.deepEqual(await deliveryStates(b.id, [sms]), new Map([[sms, "sending"]]));
    assert.ok(await claimDelivery(a.id, sms, day));
    await finishDelivery(a.id, sms, "sent");
    await finishDelivery(a.id, email, "uncertain");

    // A duplicate callback cannot release or overwrite a terminal decision.
    await finishDelivery(a.id, sms, "failed");
    await finishDelivery(a.id, sms, "uncertain");
    await finishDelivery(a.id, email, "failed");
    await finishDelivery(a.id, email, "sent");
    assert.equal(await claimDelivery(a.id, sms, day), false);
    assert.equal(await claimDelivery(a.id, email, day), false);
    assert.deepEqual(await deliveryStates(a.id, [sms, email]), new Map([[sms, "sent"], [email, "uncertain"]]));
    assert.deepEqual(await deliveryStates(b.id, [sms, email]), new Map([[sms, "sending"]]));
  });
});
