import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import type { Session } from "./auth";
import { ownerScope } from "./owner-scope";
import { ACTIVE_STATUSES } from "./constants";
import { operations, type Job } from "./owner-operations";
import { toE164 } from "./sms";

const { vendors, smsMessages, users, workOrders: w } = schema;

export const threadRef = z.strictObject({ phone: z.string().regex(/^1\d{10}$/), id: z.uuid() });
export type ThreadRef = z.infer<typeof threadRef>;

// When the operator opens a client, the cookie still identifies the same person.
// Verify the actual account and binding. Only the order in the open client's
// conversation may be queried here. Portfolio pages still require the home session.
async function boundOperator(db: DB, session: Session) {
  if (!session.siteAdmin || !session.user.siteAdmin || session.user.role !== "admin" ||
      session.user.orgId !== session.org.id || !session.user.active) return null;
  if (!session.home) return (await ownerScope(session, db)) ? session : null;
  const [actual] = await db.select().from(users)
    .where(and(eq(users.id, session.user.id), eq(users.orgId, session.home.id)));
  if (!actual?.active || !actual.siteAdmin || actual.role !== "admin" || actual.tokenVersion !== session.user.tokenVersion)
    return null;
  const principal: Session = {
    ...session, user: { ...actual, role: "admin" }, home: null, org: session.home,
  };
  return (await ownerScope(principal, db)) ? principal : null;
}

export async function canDraftInInbox(db: DB, session: Session) {
  return !!(await boundOperator(db, session));
}

export async function threadOrder(db: DB, session: Session | null, ref: ThreadRef) {
  if (!session || !threadRef.safeParse(ref).success) return null;
  const principal = await boundOperator(db, session);
  if (!principal) return null;
  const org = session.org.id;
  const [order] = await db.select({ vendorPhone: vendors.phone }).from(w)
    .leftJoin(vendors, and(eq(w.vendorId, vendors.id), eq(vendors.orgId, org), eq(vendors.active, true)))
    .where(and(eq(w.orgId, org), eq(w.id, ref.id), isNull(w.asanaItemId), inArray(w.status, ACTIVE_STATUSES)));
  if (!order) return null;
  if (toE164(order.vendorPhone) !== "+" + ref.phone && !await db.$count(smsMessages, and(
    eq(smsMessages.orgId, org), eq(smsMessages.workOrderId, ref.id), eq(smsMessages.phone, ref.phone),
  ))) return null;
  const { jobs: [job] } = await operations(db, principal, ref.id);
  if (!job || job.orgId !== org || job.id !== ref.id) return null;
  return { principal, job };
}

// Return the minimum for one editor. Never include the queue, order notes,
// previous messages, or a different contractor's contact details.
export function threadView(job: Job, phone: string) {
  const number = "+" + phone;
  const { conversation: c, reply } = job;
  const vendor = job.routes.find(r => r.role === "vendor" && r.channel === "sms" &&
    r.configured && r.recipient === number && (!c.hasContext || reply?.verification || reply?.routeId === r.id));
  const facilities = job.routes.filter(r => r.role === "facilities" && r.channel === "sms" && r.configured);
  const source = c.hasContext && reply?.id === c.sourceId;
  const currentReply = source || (!c.hasContext && reply && (!job.dispatchedAt || reply.at >= job.dispatchedAt) &&
    (!job.vendorId || job.vendorId === reply.vendorId));
  const forward = currentReply && reply?.phone === number && reply.vendorId && !reply.verification
    ? reply.body.trim() : "";
  const otherPreview = job.draft && (job.draft.route.channel !== "sms" ||
    (job.draft.route.role === "vendor" && job.draft.route.recipient !== number));
  const reason = otherPreview ? "A preview is saved for another conversation or email. Finish that preview before starting a new one."
    : job.blocked ? "This record is unavailable. Refresh and try again."
    : reply?.recover ? "Check whether the sender is a contractor or a Facilities contact."
    : c.verified ? "Facilities verified completion. No further reply is needed."
    : c.hasContext && !source ? "Review the earlier text before replying to the latest update."
    : null;
  const unread = [reply, ...job.previousReplies].filter(r => r?.unread);
  const sameThread = unread.every(r => r?.phone === number);
  const contacted = c.contacted.vendor && !c.unresolved;
  const vendorMessage = vendor && !contacted ? job.advice.vendor.message : "";
  const facilityMessage = c.contacted.facilities && !c.unresolved ? "" : job.advice.facilities.message;
  return {
    id: job.id, stamp: job.stamp, revision: job.revision, siteId: job.siteId,
    location: job.input.location, org: job.org, number: job.input.number,
    vendor, facilities, vendorMessage, facilityMessage, contacted,
    forward: forward ? "Work order #" + job.input.number + ". Contractor update\n“" + forward + "”" : "",
    reason, hold: job.hold, recover: reply?.recover && reply.phone === number ? reply.recover : null,
    reviewId: reply?.unread && sameThread ? reply.id : null, unread: unread.length,
    replyId: reply?.id, variance: c.variance, estimate: c.estimate, verified: c.verified,
    summary: source ? job.advice.vendor.reason : null,
    draft: otherPreview ? undefined : job.draft, stale: job.stale, ai: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
  };
}
export type ThreadView = ReturnType<typeof threadView>;
