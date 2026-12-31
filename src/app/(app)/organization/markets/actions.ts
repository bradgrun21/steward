"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { getSession } from "@/lib/auth";
import { ownerScope } from "@/lib/owner-scope";
import { todayIn } from "@/lib/dates";
import { availability, availabilityKey } from "@/lib/rgv-market";

export async function recordCapacity(form: FormData) {
  const db = await getDb();
  const scope = await ownerScope(await getSession(), db);
  if (!scope) return "Access denied.";
  const count = (key: string) => {
    const raw = form.get(key);
    return typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN;
  };
  const revision = count("revision");
  const sample = availability.safeParse({ city: form.get("city"), index: count("index"), days: count("days"),
    reached: count("reached"), available: count("available"), checked: todayIn("America/Chicago") });
  if (!sample.success || !Number.isSafeInteger(revision)) return "Check the counts and response window.";
  const { data: content } = sample;
  const key = availabilityKey(content.city, content.index);
  const r = schema.ownerRecords;
  const result = revision === 0
    ? await db.insert(r).values({ ...scope, key, content }).onConflictDoNothing().returning({ key: r.key })
    : await db.update(r).set({ content, updatedAt: new Date(), revision: revision + 1 }).where(and(
        eq(r.orgId, scope.orgId), eq(r.ownerId, scope.ownerId), eq(r.key, key), eq(r.revision, revision)
      )).returning({ key: r.key });
  if (!result.length) return "Another check was saved. Refresh before editing.";
  revalidatePath("/organization/markets");
  return "";
}
