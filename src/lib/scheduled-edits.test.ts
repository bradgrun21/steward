import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { readScheduledEdits, validateScheduledEdit, writeScheduledEdit } from "./scheduled-edits";

test("only a trimmed, single line of plain text or an explicit reset is allowed", () => {
  const text = "Técnico, use la puerta 4.";
  assert.deepEqual(validateScheduledEdit("a", null, "  " + text + " "), {
    ok: true, id: "a", expected: null, body: text,
  });
  assert.equal(validateScheduledEdit("a", text, null).ok, true);
  assert.equal(validateScheduledEdit("a", null, "a".repeat(480)).ok, true);
  assert.equal(validateScheduledEdit("a", undefined, text).ok, false);
  assert.equal(validateScheduledEdit("", null, text).ok, false);
  for (const body of [
    123, undefined, {}, "  ", "a".repeat(481), "\nOne", "Two\r\nlines", "Control\0",
    "Embedded\u202econtrol", "{link}", "[link]", "Visit HTTPS://x", "www.site.com", "go.example/v",
    "example。com", "127.0.0.1", "tel:123456789",
  ]) assert.equal(validateScheduledEdit("a", null, body).ok, false, String(body));
});

test("a stale or unavailable occurrence cannot overwrite another admin's text", async t => {
  const client = new PGlite();
  t.after(() => client.close());
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const org = randomUUID(), other = randomUUID(), editor = randomUUID(), colleague = randomUUID();
  await db.insert(schema.organizations).values([
    { id: org, name: "One", slug: "one" }, { id: other, name: "Two", slug: "two" },
  ]);
  await db.insert(schema.users).values([editor, colleague].map(id => ({
    id, orgId: org, role: "admin" as const, name: "Admin", email: id + "@example.org", passwordHash: "",
  })));
  const id = "visit-a", day = "2026-12-28";
  const message = (custom: string | null, via = ["Text"]) => ({ day, via, sms: { id, custom } });
  const save = (expected: string | null, body: string | null, messages = [message(expected)], who = editor) =>
    writeScheduledEdit(db, org, who, messages, { ok: true, id, expected, body });
  assert.equal((await save(null, "First", [])).ok, false);
  assert.equal((await save(null, "First", [message(null, ["Email"])])).ok, false);
  assert.equal((await save(null, "First", [message("Different")])).ok, false);
  assert.equal((await save(null, "First")).ok, true);
  assert.equal((await save(null, "Late create")).ok, false);
  assert.equal((await save("First", "Second", [message("First")], colleague)).ok, true);
  assert.equal((await save("First", "Late edit")).ok, false);
  assert.equal((await save("First", null)).ok, false);
  const [row] = await db.select().from(schema.scheduledTextEdits);
  assert.equal(row.editorId, colleague);
  assert.equal(row.day, day);
  assert.deepEqual(await readScheduledEdits(org, [id], db), new Map([[id, "Second"]]));
  assert.deepEqual(await readScheduledEdits(org, ["visit-b"], db), new Map());
  assert.deepEqual(await readScheduledEdits(org, [], db), new Map());
  assert.deepEqual(await readScheduledEdits(other, [id], db), new Map());

  await db.insert(schema.scheduledTextEdits).values({ orgId: other, occurrenceId: id, body: "Second", day });
  assert.equal((await save("Second", null)).ok, true);
  assert.equal((await save("Second", "Late edit after reset")).ok, false);
  assert.deepEqual(await readScheduledEdits(org, [id], db), new Map());
  assert.deepEqual(await readScheduledEdits(other, [id], db), new Map([[id, "Second"]]));
});
