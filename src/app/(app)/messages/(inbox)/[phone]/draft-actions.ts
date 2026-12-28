"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { resolveContractor } from "@/lib/contractor-replies";
import { readFacilitiesTeam, writeFacilitiesTeam } from "@/lib/facilities-team";
import { threadOrder, threadView, type ThreadRef } from "@/lib/inbox-draft";
import { inboxWording } from "@/lib/inbox-wording";
import { operate, type Operation, type Result } from "@/lib/owner-operations";
import { ownerScope } from "@/lib/owner-scope";

const changed = { error: "This conversation changed. Reopen the draft to check the latest details." };

async function context(ref: ThreadRef) {
  const db = await getDb();
  const match = await threadOrder(db, await getSession(), ref);
  if (!match) return null;
  return { db, ...match, view: threadView(match.job, ref.phone) };
}

function refresh() {
  revalidatePath("/messages", "layout");
  revalidatePath("/organization/operations");
}

export async function openDraft(ref: ThreadRef) {
  return (await context(ref))?.view ?? null;
}

export async function tailorDraft(ref: ThreadRef, stamp: string, role: "vendor" | "facilities"): Promise<Result> {
  const ctx = await context(ref);
  if (!ctx || ctx.view.stamp !== stamp || ctx.view.reason || ctx.view.draft ||
      !(role === "vendor" ? ctx.view.vendorMessage : role === "facilities" && ctx.view.facilityMessage))
    return changed;
  return inboxWording(ctx.job, role);
}

export async function contactsForDraft(ref: ThreadRef) {
  const ctx = await context(ref);
  if (!ctx) return null;
  return readFacilitiesTeam(ctx.db, ctx.job.orgId, ctx.job.siteId);
}
const list = z.strictObject({
  siteId: z.uuid().nullable(), revision: z.number().int().nonnegative(), users: z.array(z.uuid()),
});

export async function linkContacts(ref: ThreadRef, input: z.infer<typeof list>): Promise<Result> {
  const ctx = await context(ref);
  const parsed = list.safeParse(input);
  if (!ctx || !parsed.success || (input.siteId !== null && input.siteId !== ctx.job.siteId)) return changed;
  const scope = await ownerScope(ctx.principal, ctx.db);
  if (!scope || !await writeFacilitiesTeam(ctx.db, scope, ctx.job.orgId, input.siteId, input.revision, input.users))
    return { error: "The contact list changed. Open Manage contacts again to check it." };
  refresh();
  return { notice: "Contacts saved. Choose who gets this update." };
}

type Command = Operation | { mode: "review" | "recover"; replyId: string };
export async function updateDraft(ref: ThreadRef, revision: number, action: Command): Promise<Result> {
  const ctx = await context(ref);
  if (!ctx || ctx.view.revision !== revision || !action) return changed;
  const { db, principal, job, view } = ctx;
  if (job.draft && !view.draft) return changed;
  let result: Result;
  if (action.mode === "review" || action.mode === "recover") {
    const confirm = action.mode === "recover";
    if (!(confirm ? view.recover && action.replyId === view.replyId : view.reviewId && action.replyId === view.reviewId))
      return changed;
    result = await resolveContractor(db, principal, action.replyId, confirm ? "facilities" : "review", ref.id);
  } else {
    if (action.mode === "refine") return changed;
    if (action.mode === "preview") {
      const route = action.role === "vendor" ? view.vendor : view.facilities.find(r => r.id === action.routeId);
      if (view.reason || !route || route.id !== action.routeId || route.recipient !== action.recipient)
        return changed;
    }
    if (action.mode === "approve" && (view.reason || (job.draft?.route.role === "vendor" &&
        job.draft.route.channel === "sms" && job.draft.route.recipient !== "+" + ref.phone))) return changed;
    result = await operate(db, principal, ref.id, revision, action);
  }
  refresh();
  return result;
}
