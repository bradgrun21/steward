import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { todayIn } from "./dates";
import { snapshot } from "./repair";
import { fleetRecords } from "./unit-records";
import { isUuid } from "./asset-lookup";

export async function repairData(org: { id: string; timezone: string }, requested: string[], exclude?: string) {
  const ids = [...new Set(requested.filter(isUuid))];
  if (!ids.length) return [];
  const db = await getDb(),
    a = schema.assets;
  const units = await db
    .select()
    .from(a)
    .where(and(eq(a.orgId, org.id), inArray(a.id, ids), eq(a.status, "active")));
  const eligible = units.filter((u) => !u.kind);
  const records = await fleetRecords(
    org.id,
    eligible.map((u) => u.id),
    org.timezone,
  );
  const today = todayIn(org.timezone);
  return eligible.map((u) => snapshot(u, records.get(u.id) ?? [], today, exclude));
}
