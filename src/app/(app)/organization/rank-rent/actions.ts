"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { getSession } from "@/lib/auth";
import { ownerScope } from "@/lib/owner-scope";
import { reviewKey, runRentScan } from "@/lib/rent-store";
import { bundleResearch, reviewInput } from "@/lib/rent-input";
import { todayIn } from "@/lib/dates";

export async function saveReview(form: FormData) {
  const db = await getDb();
  const scope = await ownerScope(await getSession(),db);
  if (!scope) return "No access.";
  const raw = form.get("revision");
  const version = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN;
  const parsed = reviewInput.safeParse({city:form.get("city"),service:form.get("service"),
    stage:form.get("stage"),buyer:form.get("buyer"),note:form.get("note"),checked:todayIn("America/Chicago")});
  if (!parsed.success || !Number.isSafeInteger(version)) return "Check the service, city and note.";
  const content = parsed.data;
  const r = schema.ownerRecords;
  const key = reviewKey(content.city,content.service);
  const saved = version === 0
    ? await db.insert(r).values({...scope,key,content}).onConflictDoNothing().returning({key:r.key})
    : await db.update(r).set({content,revision:version+1,updatedAt:new Date()}).where(and(
      eq(r.orgId,scope.orgId),eq(r.ownerId,scope.ownerId),eq(r.key,key),eq(r.revision,version))).returning({key:r.key});
  if (!saved.length) return "This opportunity changed. Reload before saving again.";
  revalidatePath("/organization/rank-rent");
  return "";
}

export async function importResearch(form: FormData) {
  const db = await getDb();
  const scope = await ownerScope(await getSession(),db);
  if (!scope) return "No access.";
  const files = form.getAll("research");
  const parts: string[] = [];
  let bytes = 0;
  if (!files.length || files.length > 10) return "Select up to 10 research files.";
  for (const file of files) {
    if (typeof file === "string" || !file.size || (bytes += file.size) > 800000)
      return "Use nonempty research files up to 800 KB combined.";
    parts.push((await file.text()).trim());
  }
  let raw: string;
  try { raw = bundleResearch(parts); }
  catch { return "Select one snapshot or a set of research lists. No observations were changed."; }
  const result = await runRentScan(db,true,raw,scope);
  if (!result || result.invalid) return "Couldn’t verify this file. No observations were changed.";
  revalidatePath("/organization/rank-rent");
  return "Checked the batch. Current totals include " + result.demand + " pairs with demand and "
    + result.sampled + " with web samples.";
}
