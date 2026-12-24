import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { schema } from "@/db";
import { workLocations } from "./work-locations";
import { insertWorkOrders } from "./work-orders";

test("multi-location work validates every site, deduplicates and retains approvals", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [org, other] = await db
    .insert(schema.organizations)
    .values([
      { name: "Team", slug: "team", requireApproval: true },
      { name: "Other", slug: "other" },
    ])
    .returning();
  const [a, b, c] = await db
    .insert(schema.locations)
    .values([
      { name: "North", orgId: org.id },
      { name: "South", orgId: org.id },
      { name: "Other", orgId: other.id },
    ])
    .returning();
  const fd = new FormData();
  const check = () => workLocations(db, org.id, fd);
  assert.deepEqual(await check(), { ids: [] });
  fd.set("multipleLocations", "yes");
  assert.ok((await check()).error);
  for (const id of [a.id, b.id, a.id]) fd.append("locationId", id);
  const selection = await check();
  assert.deepEqual(selection.ids, [a.id, b.id]);
  assert.ok((await workLocations(db, org.id, fd, true)).error);
  for (const name of ["assetId", "moreAssetIds", "pinMapId", "stickerPhoto"]) {
    fd.set(name, "selected");
    assert.ok((await check()).error);
    fd.delete(name);
  }
  fd.append("locationId", c.id);
  assert.ok((await check()).error);
  const orders = await db.transaction((tx) =>
    insertWorkOrders(
      tx,
      org,
      false,
      selection.ids!.map((locationId) => ({
        title: "Check doors",
        source: "staff",
        locationId,
      })),
    ),
  );
  assert.deepEqual(
    orders.map((o) => o.locationId),
    [a.id, b.id],
  );
  assert.equal(orders[1].number, orders[0].number + 1);
  assert.ok(orders.every((o) => o.approvalStatus === "pending"));
  assert.equal((await db.select().from(schema.workOrderEvents)).length, 2);
});
