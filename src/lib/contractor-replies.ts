import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import type { Session } from "./auth";
import { ownerScope } from "./owner-scope";
import { ACTIVE_STATUSES } from "./constants";
import { toE164 } from "./sms";
import { readPhoto, removeStored, savePhotoBuffer } from "./uploads";
import { references, replyMatch, type ReplyCandidate } from "./reply-match";
import { facilitiesMatch, type FacilityCandidate } from "./facilities-match";
import { analyzeReply, detailedConfirmation, localInsight, verificationIntent, type ReplyInsight } from "./reply-insight";
import type { Route } from "./ops-data";

const {
  contractorReplies: r,
  smsMessages: s,
  workOrders: w,
  workOrderEvents,
  jobTechs,
  vendorContacts,
} = schema;
type Reply = typeof r.$inferSelect;
export type Verification = NonNullable<Reply["verification"]>;
export type ResolutionAction = "review" | "attach" | "facilities" | "dismiss";
export type PendingReply = {
  id: string;
  body: string;
  phone: string;
  at: string;
  reason: string;
  candidates: ReplyCandidate[];
  facilities: FacilityCandidate[];
  verification: Verification | null;
  reference: number | null;
  photoCount: number;
};
export type MatchedReply = {
  id: string;
  body: string;
  phone: string;
  at: string;
  vendor: string;
  vendorId: string | null;
  verification: Verification | null;
  recover: Verification | null;
  techId: string | null;
  insight: ReplyInsight;
  routeId: string | null;
  unread: boolean;
  photoCount: number;
  pending: boolean;
};
export type Defer = (work: () => Promise<void>) => void;

// A previously contacted contractor may no longer be on the active vendor list.
// Do not route their reply into new-request intake or send an automatic greeting.
export async function contractorNumber(db: DB, phone: string) {
  const digits = phone.slice(1);
  if (await db.$count(jobTechs, eq(jobTechs.phone, digits))) return true;
  if (
    await db.$count(
      s,
      and(eq(s.phone, digits), eq(s.direction, "out"), eq(s.failed, false), isNotNull(s.vendorId)),
    )
  )
    return true;
  const contacts = await db
    .select({ phone: vendorContacts.phone })
    .from(vendorContacts)
    .where(isNotNull(vendorContacts.phone));
  return contacts.some((c) => toE164(c.phone) === phone);
}

const stale = { error: "This text or work order changed. Refresh and check it again." };
function uniqueJobs(candidates: ReplyCandidate[]) {
  return candidates.filter((c) => candidates.filter((other) => other.id === c.id).length === 1);
}
function same(a: Reply["candidates"][number], b: ReplyCandidate) {
  return a.id === b.id && a.orgId === b.orgId && a.vendorId === b.vendorId && a.techId === b.techId;
}

function singleReference(body: string) {
  const refs = references(body);
  return refs?.size === 1 ? [...refs][0] : null;
}

// Older callbacks stored [] even when they skipped the lookup entirely. Only
// retry these newly recognized, still-unmatched replies in private review.
function canRecheckFacilities(row: Reply) {
  return (
    row.facilityCandidates?.length === 0 &&
    !row.insight.facilitiesChecked &&
    !row.workOrderId &&
    !row.reviewedAt &&
    row.candidates.length > 0 &&
    detailedConfirmation(row.body)
  );
}

function allowedFacility(row: Reply, c: FacilityCandidate) {
  // Legacy rows can be matched against requests actually sent before receipt.
  return (
    row.facilityCandidates === null ||
    row.facilityCandidates.some((a) => a.id === c.id && a.orgId === c.orgId && a.userId === c.userId) ||
    (canRecheckFacilities(row) && row.candidates.some((a) => a.id === c.id && a.orgId === c.orgId))
  );
}

async function facilityOptions(db: DB, row: Reply) {
  if (row.verification || !verificationIntent(row.body)) return [];
  if (row.facilityCandidates?.length === 0 && !canRecheckFacilities(row)) return [];
  const current = await facilitiesMatch(db, row.phone, row.body, row.receivedAt);
  return current.candidates.filter((c) => allowedFacility(row, c));
}

async function copyPhotos(row: Reply, orgId: string) {
  const photos: string[] = [];
  for (const name of row.photos) {
    const file = await readPhoto(row.id, name);
    const copied = file && (await savePhotoBuffer(orgId, file.data));
    if (!copied) throw new Error("Could not attach a work order photo");
    photos.push(copied);
  }
  return photos;
}

/** A verification is a reported result, never permission to close, book or bill.
 * Shared phones always require the owner to confirm the role and order. */
async function attachFacility(db: DB, row: Reply, target: FacilityCandidate, ownerId: string | null) {
  const verification = verificationIntent(row.body);
  const { id: workOrderId, orgId, userId } = target;
  if (!verification || row.verification || !allowedFacility(row, target)) return false;
  const [job] = await db
    .select({ id: w.id })
    .from(w)
    .where(
      and(
        eq(w.id, workOrderId),
        eq(w.orgId, orgId),
        isNull(w.asanaItemId),
        inArray(w.status, ACTIVE_STATUSES),
      ),
    )
    .for("update");
  if (!job) return false;
  const fresh = await facilitiesMatch(db, row.phone, row.body, row.receivedAt);
  const valid = (c: FacilityCandidate) => c.id === workOrderId && c.orgId === orgId && c.userId === userId;
  if (!(ownerId ? fresh.candidates.some(valid) : fresh.match && valid(fresh.match))) return false;
  const correcting = row.workOrderId !== null;
  let photos = row.photos;
  if (correcting) {
    // Owner review of an earlier verification previously logged as a vendor reply.
    if (!ownerId || row.orgId !== orgId || row.workOrderId !== workOrderId || row.facilityCandidates !== null)
      return false;
    const [updated] = await db
      .update(s)
      .set({ userId, vendorId: null })
      .where(
        and(
          eq(s.providerId, row.providerId),
          eq(s.orgId, orgId),
          eq(s.workOrderId, workOrderId),
          eq(s.phone, row.phone.slice(1)),
          eq(s.direction, "in"),
        ),
      )
      .returning({ id: s.id });
    if (!updated) return false;
  } else {
    photos = await copyPhotos(row, orgId);
    const [saved] = await db
      .insert(s)
      .values({
        orgId,
        userId,
        workOrderId,
        phone: row.phone.slice(1),
        direction: "in",
        body: row.body,
        providerId: row.providerId,
        createdAt: row.receivedAt,
        photos,
      })
      .onConflictDoNothing()
      .returning({ id: s.id });
    if (!saved) throw new Error("Duplicate verification");
  }
  const status =
    verification === "verified" ? "Facilities verified completion" : "Facilities reports an unresolved issue";
  await db.insert(workOrderEvents).values({
    orgId,
    workOrderId,
    userId,
    type: "comment",
    body:
      (correcting ? "Sender corrected by owner. " : "") +
      status +
      " · " +
      target.name +
      "\n" +
      row.body.slice(0, 1000),
  });
  await db
    .update(r)
    .set({
      orgId,
      workOrderId,
      vendorId: null,
      techId: null,
      sender: target.name,
      verification,
      photos,
      candidates: [],
      facilityCandidates: [],
      reason: "",
      resolvedBy: ownerId,
      reviewedAt: null,
    })
    .where(eq(r.id, row.id));
  return true;
}
async function clearStage(id: string, names: string[]) {
  for (const name of names) await removeStored(id, name);
}

// Run within the same transaction as the single-use claim. A contractor statement
// is evidence, never a booking, charge, completion, assignment or spending approval.
async function attach(db: DB, row: Reply, target: ReplyCandidate, ownerId: string | null) {
  const { id: workOrderId, orgId, vendorId, techId } = target;
  const [job] = await db
    .select({ id: w.id, photos: w.photos })
    .from(w)
    .where(
      and(
        eq(w.id, workOrderId),
        eq(w.orgId, orgId),
        isNull(w.asanaItemId),
        inArray(w.status, ACTIVE_STATUSES),
      ),
    )
    .for("update");
  if (!job) return false;
  const fresh = await replyMatch(db, row.phone, row.body);
  if (
    ownerId
      ? !uniqueJobs(fresh.candidates).some((v) => same(v, target))
      : !fresh.match || !same(fresh.match, target)
  )
    return false;
  let sender = target.vendor;
  if (techId) {
    const [tech] = await db
      .select({ name: jobTechs.name })
      .from(jobTechs)
      .where(and(eq(jobTechs.id, techId), eq(jobTechs.workOrderId, workOrderId), eq(jobTechs.orgId, orgId)));
    if (!tech) return false;
    sender = tech.name + " · " + sender;
  }
  // Unmatched MMS files stay outside client upload directories until resolution.
  const photos = await copyPhotos(row, orgId);
  const [saved] = await db
    .insert(s)
    .values({
      orgId,
      vendorId,
      phone: row.phone.slice(1),
      direction: "in",
      body: row.body,
      workOrderId,
      photos,
      providerId: row.providerId,
      createdAt: row.receivedAt,
    })
    .onConflictDoNothing()
    .returning({ id: s.id });
  if (!saved) throw new Error("Duplicate contractor text");
  if (techId && photos.length)
    await db
      .update(w)
      .set({ photos: [...job.photos, ...photos] })
      .where(and(eq(w.id, workOrderId), eq(w.orgId, orgId)));
  const media = photos.length
    ? " (" + photos.length + " photo" + (photos.length > 1 ? "s" : "") + " in Messages)"
    : "";
  const facts = [
    row.insight.timing,
    ...row.insight.amounts.map((a) => a.label + " $" + (a.cents / 100).toFixed(2)),
  ].filter(Boolean);
  const note = facts.length ? "\nReported details to verify · " + facts.join(" · ") : "";
  await db.insert(workOrderEvents).values({
    orgId,
    workOrderId,
    type: "vendor",
    body:
      sender +
      " texted" +
      media +
      ": " +
      row.body.slice(0, 1000) +
      (row.body.length > 1000 ? "…" : "") +
      note +
      (singleReference(row.body) && singleReference(row.body) !== target.number
        ? "\nOwner confirmed the corrected order #" + target.number + "."
        : ""),
  });
  await db
    .update(r)
    .set({
      workOrderId,
      orgId,
      vendorId,
      techId,
      sender,
      photos,
      candidates: [],
      facilityCandidates: [],
      reason: "",
      resolvedBy: ownerId,
    })
    .where(eq(r.id, row.id));
  return true;
}

export async function receiveContractor(
  db: DB,
  input: {
    phone: string;
    body: string;
    providerId: string | null;
    allowFacility?: boolean;
    loadPhotos: (folder: string) => Promise<string[]>;
  },
  defer?: Defer,
) {
  const { phone, body, providerId } = input;
  if (providerId && (await db.$count(r, eq(r.providerId, providerId)))) return;
  const id = randomUUID();
  const photos = await input.loadPhotos(id);
  const insight = localInsight(body);
  const outcome = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(r)
      .values({ id, providerId: providerId ?? "unidentified-" + id, body, phone, photos, insight })
      .onConflictDoNothing()
      .returning();
    if (!row) return "duplicate";
    const resolution = await replyMatch(tx, phone, body);
    const facility = verificationIntent(body) ? await facilitiesMatch(tx, phone, body, row.receivedAt) : null;
    const facilityCandidates = (facility?.candidates ?? []).map(({ id, orgId, userId }) => ({
      id,
      orgId,
      userId,
    }));
    if (
      providerId &&
      input.allowFacility &&
      facility?.match &&
      !resolution.candidates.length &&
      (await attachFacility(tx, row, facility.match, null))
    )
      return "attached";
    if (
      providerId &&
      !facilityCandidates.length &&
      resolution.match &&
      (await attach(tx, row, resolution.match, null))
    )
      return "attached";
    const candidates = uniqueJobs(resolution.candidates).map(({ id, orgId, vendorId, techId }) => ({
      id,
      orgId,
      vendorId,
      techId,
    }));
    await tx
      .update(r)
      .set({
        facilityCandidates,
        // Preserve a genuine empty lookup even if a contact becomes eligible later.
        insight: facility ? { ...insight, facilitiesChecked: true } : insight,
        reason: !providerId
          ? "Missing message identifier. Verify this text."
          : facilityCandidates.length && !input.allowFacility
            ? "This phone may represent the contractor or facilities. Confirm who replied."
            : input.allowFacility && facility
              ? facility.reason
              : resolution.reason || "Check this work order.",
        candidates,
      })
      .where(eq(r.id, row.id));
    return "review";
  });
  if (outcome !== "review") await clearStage(id, photos);
  if (outcome === "duplicate" || !body || verificationIntent(body) || !process.env.ANTHROPIC_API_KEY?.trim())
    return;
  // The signed callback already committed the original, extracted facts and local
  // draft inputs. Optional AI can improve classification, never change routing.
  const enrich = async () => {
    try {
      const analysis = await analyzeReply(body);
      if (analysis.source === "ai")
        await db
          .update(r)
          .set({ insight: analysis })
          .where(and(eq(r.id, id), isNull(r.reviewedAt)));
    } catch {
      /* Local evidence and draft remain usable. */
    }
  };
  if (defer) defer(enrich);
  else await enrich();
}

// All portfolio reads below are restricted to owner-checked callers.
export async function pendingReplies(db: DB, phone?: string): Promise<PendingReply[]> {
  const rows = await db
    .select()
    .from(r)
    .where(and(isNull(r.workOrderId), isNull(r.reviewedAt), phone ? eq(r.phone, phone) : undefined))
    .orderBy(desc(r.receivedAt));
  const pending: PendingReply[] = [];
  for (const row of rows) {
    const current = await replyMatch(db, row.phone, row.body);
    const reference = singleReference(row.body);
    const options = uniqueJobs(current.candidates).filter((c) => row.candidates.some((v) => same(v, c)));
    const candidates = options.some((c) => c.number === reference)
      ? options.filter((c) => c.number === reference)
      : options;
    const facilities = (await facilityOptions(db, row)).filter((c) => !reference || c.number === reference);
    pending.push({
      id: row.id,
      phone: row.phone,
      body: row.body,
      at: row.receivedAt.toISOString(),
      reason: row.reason,
      verification: verificationIntent(row.body),
      facilities,
      reference,
      candidates,
      photoCount: row.photos.length,
    });
  }
  return pending;
}

export async function matchedReplies(db: DB, orders: { id: string; orgId: string; routes: Route[] }[]) {
  const jobs = new Map(orders.map((o) => [o.id, o]));
  const grouped = new Map<string, MatchedReply[]>();
  if (!orders.length) return grouped;
  const rows = await db
    .select()
    .from(r)
    .where(inArray(r.workOrderId, [...jobs.keys()]))
    .orderBy(desc(r.receivedAt), desc(r.id));
  for (const row of rows) {
    const job = row.workOrderId && jobs.get(row.workOrderId);
    if (!job || job.orgId !== row.orgId || (!row.vendorId && !row.verification)) continue;
    const list = grouped.get(job.id) ?? [];
    const route = job.routes.find(
      (t) =>
        t.configured &&
        t.role === (row.verification ? "facilities" : "vendor") &&
        t.vendorId === row.vendorId &&
        t.channel === "sms" &&
        t.recipient === row.phone,
    );
    list.push({
      verification: row.verification,
      recover:
        !list.length &&
        row.facilityCandidates === null &&
        (await facilityOptions(db, row)).some(
          (c) =>
            c.id === row.workOrderId &&
            c.orgId === row.orgId &&
            (!singleReference(row.body) || c.number === singleReference(row.body)),
        )
          ? verificationIntent(row.body)
          : null,
      id: row.id,
      phone: row.phone,
      body: row.body,
      at: row.receivedAt.toISOString(),
      vendor: row.sender,
      vendorId: row.vendorId,
      techId: row.techId,
      routeId: route?.id ?? null,
      photoCount: row.photos.length,
      insight: row.insight,
      unread: !row.reviewedAt,
      pending: false,
    });
    grouped.set(job.id, list);
  }
  return grouped;
}

export async function replyCount(db: DB, session: Session | null) {
  if (!(await ownerScope(session, db))) return 0;
  const [total] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(r)
    .leftJoin(w, and(eq(w.id, r.workOrderId), eq(w.orgId, r.orgId)))
    .where(
      and(
        isNull(r.reviewedAt),
        or(isNull(r.workOrderId), and(inArray(w.status, ACTIVE_STATUSES), isNull(w.asanaItemId))),
      ),
    );
  return total.n;
}

export async function resolveContractor(
  db: DB,
  session: Session | null,
  id: string,
  action: ResolutionAction,
  jobId?: string,
  correction?: string,
): Promise<{ error: string; notice?: never } | { notice: string; error?: never }> {
  const scope = await ownerScope(session, db);
  if (!scope) return { error: "Access unavailable." };
  if (
    !z.uuid().safeParse(id).success ||
    !["attach", "facilities", "dismiss", "review"].includes(action) ||
    (action !== "dismiss" && !z.uuid().safeParse(jobId).success)
  )
    return stale;
  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(r)
      .where(
        and(
          eq(r.id, id),
          action === "facilities" ? or(isNull(r.reviewedAt), isNotNull(r.workOrderId)) : isNull(r.reviewedAt),
        ),
      )
      .for("update");
    if (!row) return null;
    if (action === "facilities") {
      const target = (await facilityOptions(tx, row)).find((c) => c.id === jobId);
      const reference = singleReference(row.body);
      if (
        !target ||
        (reference && target.number !== reference) ||
        !(await attachFacility(tx, row, target, scope.ownerId))
      )
        return null;
      return {
        notice: "Facilities response recorded on #" + target.number + ". Review the result before closing.",
        photos: row.workOrderId ? [] : row.photos,
      };
    }
    if (action === "review") {
      if (!row.orgId || row.workOrderId !== jobId || !jobId) return null;
      const replies = await tx
        .select({ id: r.id })
        .from(r)
        .where(and(eq(r.workOrderId, jobId), eq(r.orgId, row.orgId), isNull(r.reviewedAt)))
        .orderBy(desc(r.receivedAt), desc(r.id));
      if (replies[0]?.id !== id) return null;
      await tx
        .update(r)
        .set({ reviewedAt: new Date(), resolvedBy: scope.ownerId })
        .where(
          inArray(
            r.id,
            replies.map((v) => v.id),
          ),
        );
      return { notice: "Marked reviewed. No message sent.", photos: [] };
    }
    if (row.workOrderId) return null;
    if (action === "dismiss") {
      await tx
        .update(r)
        .set({ reviewedAt: new Date(), resolvedBy: scope.ownerId, photos: [] })
        .where(eq(r.id, id));
      return { notice: "Dismissed. No work order changed.", photos: row.photos };
    }
    const current = await replyMatch(tx, row.phone, row.body);
    const eligible = uniqueJobs(current.candidates).filter((c) => row.candidates.some((v) => same(v, c)));
    const target = eligible.find((v) => v.id === jobId);
    const reference = singleReference(row.body);
    if (
      !target ||
      (reference &&
        reference !== target.number &&
        (eligible.some((c) => c.number === reference) || correction !== String(target.number))) ||
      !(await attach(tx, row, target, scope.ownerId))
    )
      return null;
    return {
      notice: "Text attached to #" + target.number + ". Review the suggested reply.",
      photos: row.photos,
    };
  });
  if (!result) return stale;
  await clearStage(id, result.photos);
  return { notice: result.notice };
}
