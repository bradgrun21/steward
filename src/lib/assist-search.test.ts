import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { searchRecords } from "./assist-search";

test("Ask Steward links approved guides for the selected room and its equipment", async () => {
  const client = new PGlite();
  try {
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: "drizzle" });
    const orgId = randomUUID(), userId = randomUUID(), root = randomUUID(), room = randomUUID();
    const projector = randomUUID(), remote = randomUUID(), other = randomUUID();
    const scope = { orgId, userId, reviewer: true, buildings: [{ id: root, name: "South", campus: "Mission" }] };
    await db.insert(schema.organizations).values({ id: orgId, name: "Demo", slug: "demo" });
    await db.insert(schema.users).values({ id: userId, name: "Test", orgId, email: "demo@example.com", passwordHash: "" });
    await db.insert(schema.locations).values([
      { id: root, orgId, name: "South" }, { id: room, orgId, parentId: root, name: "Auditorium" },
      { id: other, orgId, name: "Out of scope" },
    ]);
    await db.insert(schema.assets).values([
      { id: projector, orgId, locationId: room, name: "Projector", code: "DISPLAY" },
      { id: remote, orgId, locationId: room, name: "Remote", code: "REMOTE" },
    ]);
    const guideId = randomUUID();
    const draft = { kind: "troubleshooting" as const, title: "No signal", when: "No image",
      steps: ["Check the display input"], success: "", stop: "Contact the AV team" };
    const record = { orgId, proposedBy: userId, state: "approved" as const, reviewedBy: userId, draft };
    await db.insert(schema.facilityGuides).values([
      { ...record, id: guideId, assetId: projector },
      { ...record, locationId: room, draft: { ...draft, kind: "procedure", title: "Closing checklist" } },
      { ...record, locationId: other },
      { ...record, assetId: projector, state: "pending", reviewedBy: null },
      { ...record, assetId: projector, state: "archived" },
    ]);
    const ask = (path: string, text = "") => searchRecords(db, null, scope, text, path);
    const [result] = await ask("", "Projector no signal");
    assert.deepEqual(result, {
      title: "No signal", source: "Approved troubleshooting guide",
      detail: "Projector · Mission · South · Auditorium · DISPLAY", href: "/guides?guide=" + guideId,
    });
    assert.equal((await ask("/locations/" + room)).length, 2);
    assert.equal((await ask("/locations/" + root)).length, 2);
    assert.deepEqual(await ask("/assets/" + projector), [result]);
    assert.deepEqual(await ask("/assets/" + remote), []);
    assert.deepEqual(await ask("/locations/" + other), []);
    assert.deepEqual(await ask("/locations/invalid", "No signal"), []);
    assert.deepEqual(await searchRecords(db, null, null, "No signal", ""), []);
    assert.deepEqual(await ask("", "No signal"), [result]);
    assert.deepEqual(await ask(""), []);
  } finally {
    await client.close();
  }
});
