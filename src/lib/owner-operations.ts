import { randomUUID } from "node:crypto";
import { and, eq, like, isNull, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import type { Session } from "./auth";
import { ownerScope } from "./owner-scope";
import { readOrders, type OpsOrder } from "./ops-data";
import { refine } from "./ops-advice";
import { matchedReplies, pendingReplies } from "./contractor-replies";
import { workConversation } from "./work-conversation";
import { sendEmailStatus } from "./notify";
import { sendSmsDetailed } from "./sms";
import { FOOTER } from "./sms-templates";

const records = schema.ownerRecords;
const role = z.enum(["vendor", "facilities"]);
const route = z.object({
  id: z.string(),
  role,
  name: z.string(),
  recipient: z.string(),
  channel: z.enum(["sms", "email"]),
  from: z.string(),
  configured: z.boolean(),
  userId: z.string().nullable(),
  vendorId: z.string().nullable(),
});
const copy = z.object({
  route,
  subject: z.string(),
  body: z.string(),
  text: z.string(),
});
const draft = copy.extend({
  token: z.uuid(),
  stamp: z.string(),
  at: z.iso.datetime(),
  state: z.enum(["review", "sending", "uncertain"]),
});
const entry = z.object({ at: z.iso.datetime(), note: z.string(), copy: copy.optional() });
const record = z.object({
  label: z.string(),
  draft: draft.optional(),
  history: z.array(entry),
  follow: z.object({ at: z.iso.datetime(), stamp: z.string() }).optional(),
});
type RecordData = z.infer<typeof record>;
export type Draft = z.infer<typeof draft>;
const command = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("refine"), role, stamp: z.string() }),
  z.strictObject({
    mode: z.literal("preview"),
    role,
    stamp: z.string(),
    routeId: z.string(),
    recipient: z.string(),
    body: z.string().trim().min(1).max(4000),
    subject: z
      .string()
      .trim()
      .max(160)
      .regex(/^[^\r\n]*$/),
  }),
  z.strictObject({ mode: z.literal("discard") }),
  z.strictObject({ mode: z.literal("checked"), token: z.uuid(), checked: z.literal(true) }),
  z.strictObject({
    mode: z.literal("follow"),
    minutes: z.union([z.literal(0), z.literal(15), z.literal(60), z.literal(1440)]),
    stamp: z.string(),
  }),
  z.strictObject({ mode: z.literal("approve"), approved: z.literal(true), token: z.uuid() }),
]);
export type Operation = z.infer<typeof command>;
export type Result = { error?: string; notice?: string; message?: string };
type Scope = NonNullable<Awaited<ReturnType<typeof ownerScope>>>;
function scoped(s: Scope) {
  return and(eq(records.orgId, s.orgId), eq(records.ownerId, s.ownerId));
}

function complete(body: string, job: OpsOrder, target: z.infer<typeof route>) {
  return target.channel === "sms" ? job.brand + ": " + body + " " + FOOTER : body;
}
function valid(job: OpsOrder, d: Draft) {
  const current = job.routes.find((r) => r.id === d.route.id);
  return (
    !!current &&
    current.configured &&
    current.role === d.route.role &&
    current.recipient === d.route.recipient &&
    current.name === d.route.name &&
    current.from === d.route.from &&
    current.channel === d.route.channel &&
    current.vendorId === d.route.vendorId &&
    current.userId === d.route.userId &&
    d.stamp === job.stamp &&
    Date.parse(d.at) + 86400000 > Date.now() &&
    complete(d.body, job, current) === d.text
  );
}

export async function operations(db: DB, session: Session | null) {
  const scope = await ownerScope(session, db);
  if (!scope) throw new Error("No access");
  const [orders, rows, unmatched] = await Promise.all([
    readOrders(db),
    db
      .select()
      .from(records)
      .where(and(scoped(scope), like(records.key, "ops:%"))),
    pendingReplies(db),
  ]);
  const saved = new Map<string, { data: RecordData; revision: number }>();
  const activity: Array<z.infer<typeof entry> & { id: string; label: string }> = [];
  const invalid = new Set<string>();
  for (const row of rows) {
    const id = row.key.slice(4);
    const parsed = record.safeParse(row.content);
    if (!parsed.success) {
      invalid.add(id);
      continue;
    }
    const data = parsed.data;
    saved.set(id, { data, revision: row.revision });
    for (const item of data.history) activity.push({ ...item, id, label: data.label });
  }
  const threads = await matchedReplies(db, orders);
  const now = Date.now();
  const jobs = orders.map((job) => {
    const texts = threads.get(job.id) ?? [];
    const row = saved.get(job.id);
    const { advice, conversation } = workConversation(job, texts, row?.data.history ?? []);
    const reply =
      texts.find((m) => m.unread) ?? texts.find((m) => m.id === conversation.sourceId) ?? texts.at(0);
    const d = row?.data.draft;
    const follow = row?.data.follow;
    const changed = !!follow && follow.stamp !== job.stamp;
    return {
      ...job,
      reply,
      advice,
      conversation,
      previousReplies: texts.filter((m) => m.id !== reply?.id),
      revision: row?.revision ?? 0,
      lastSent: row?.data.history.find((item) => item.note === "Accepted by provider"),
      blocked: invalid.has(job.id),
      draft: d,
      stale: !!d && !valid(job, d),
      changed,
      followAt: changed ? undefined : follow?.at,
      waiting: !reply?.unread && !d && !changed && !!follow && Date.parse(follow.at) > now,
    };
  });
  return {
    jobs,
    unmatched,
    activity: activity.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100),
    home: scope.orgId,
    now,
  };
}
export type QueueData = Awaited<ReturnType<typeof operations>>;
export type Job = QueueData["jobs"][number];

type Delivery = "sent" | "failed" | "uncertain";
async function deliver(d: Draft, j: OpsOrder): Promise<Delivery> {
  const { route: r } = d;
  if (r.channel === "email") return sendEmailStatus({ to: r.recipient, subject: d.subject, text: d.text });
  const result = await sendSmsDetailed(r.recipient, d.text, {
    orgId: j.orgId,
    workOrderId: j.id,
    userId: r.userId,
    vendorId: r.vendorId,
  });
  return result.ok ? "sent" : result.uncertain ? "uncertain" : "failed";
}

const stale = { error: "This review changed or expired. Refresh and check the work order and recipient again." };
const uncertain = "Delivery is unconfirmed. Check the provider before contacting this person again.";
// Private records only. This code cannot assign a vendor, accept a quote, change
// work status, or create a scheduled send. A preview is a single-use capability
// bound to this owner, work order, recipient, message and database revision.
export async function operate(
  db: DB,
  session: Session | null,
  id: string,
  revision: number,
  raw: unknown,
  send = deliver,
): Promise<Result> {
  const scope = await ownerScope(session, db);
  if (!scope) return { error: "Access unavailable." };
  const parsed = command.safeParse(raw);
  if (!z.uuid().safeParse(id).success || !Number.isSafeInteger(revision) || revision < 0 || !parsed.success)
    return { error: "Check the message and approval details." };
  const c = parsed.data;
  const key = "ops:" + id;
  const where = and(scoped(scope), eq(records.key, key));
  const [row] = await db.select().from(records).where(where);
  if ((row?.revision ?? 0) !== revision) return stale;
  const saved = record.safeParse(row ? row.content : { label: "", history: [] });
  if (!saved.success) return stale;
  const state = saved.data;
  const d = state.draft;
  const at = new Date().toISOString();
  const log = (note: string, message?: Draft) => {
    state.history.unshift({ at, note, copy: message ? copy.parse(message) : undefined });
    state.history = state.history.slice(0, 50);
  };
  const write = async (expected = revision) => {
    const content = record.parse(state);
    const updated =
      expected === 0
        ? await db
            .insert(records)
            .values({ ...scope, key, content })
            .onConflictDoNothing()
            .returning({ key: records.key })
        : await db
            .update(records)
            .set({ content, revision: expected + 1, updatedAt: new Date() })
            .where(and(where, eq(records.revision, expected)))
            .returning({ key: records.key });
    return updated.length === 1;
  };
  const save = async (notice: string) => ((await write()) ? { notice } : stale);
  if (d && d.state !== "review") {
    if (c.mode !== "checked" || d.token !== c.token) return { error: uncertain };
    if (d.state === "sending" && Date.parse(d.at) + 60000 > Date.now())
      return { error: "Allow a minute for the provider to respond." };
    log("Delivery checked manually. No retry.", d);
    delete state.draft;
    return save("Check recorded. Nothing was resent.");
  }
  const [job] = await readOrders(db, id);
  if (!job || ("stamp" in c && job.stamp !== c.stamp)) return stale;
  state.label = job.org + " · #" + job.input.number + " " + job.input.title;
  if (c.mode === "discard" && d) {
    delete state.draft;
    log("Preview discarded");
    return save("Preview discarded.");
  }
  if (c.mode === "follow" && !d) {
    const replies = schema.contractorReplies;
    if (
      c.minutes &&
      (await db.$count(
        replies,
        and(eq(replies.orgId, job.orgId), eq(replies.workOrderId, id), isNull(replies.reviewedAt)),
      ))
    )
      return { error: "Review the new contractor text before moving this order to Waiting." };
    if (c.minutes) state.follow = { at: new Date(Date.now() + c.minutes * 60000).toISOString(), stamp: job.stamp };
    else delete state.follow;
    log(
      c.minutes
        ? "Follow-up set for " + (c.minutes === 1440 ? "24 hours" : c.minutes + " minutes")
        : "Returned to attention",
    );
    return save("Queue updated. No message scheduled.");
  }
  if (c.mode === "refine") {
    const result = await refine(job.input, c.role);
    return result.error ? { error: result.error } : { message: result.advice[c.role].message };
  }
  if (c.mode === "preview") {
    const target = job.routes.find((r) => r.id === c.routeId && r.role === c.role && r.recipient === c.recipient);
    if (!target?.configured)
      return { error: "This contact or channel is unavailable. Refresh to check your options." };
    const text = complete(c.body, job, target);
    if (target.channel === "sms" && text.length > 1500)
      return { error: "Shorten the text to fit 1,500 characters including the footer." };
    if (target.channel === "email" && !c.subject) return { error: "Add an email subject." };
    state.draft = {
      token: randomUUID(),
      stamp: job.stamp,
      route: target,
      at,
      state: "review",
      subject: target.channel === "email" ? c.subject : "",
      body: c.body,
      text,
    };
    delete state.follow;
    return save("Preview saved. Nothing has been sent.");
  }
  if (c.mode !== "approve" || !d || c.token !== d.token || !valid(job, d)) return stale;

  const replies = schema.contractorReplies;
  const smsRecipient = d.route.channel === "sms" ? d.route.recipient : null;
  const unresolved = async () =>
    !!smsRecipient &&
    !!(await db.$count(
      replies,
      and(eq(replies.phone, smsRecipient), isNull(replies.workOrderId), isNull(replies.reviewedAt)),
    ));
  if (await unresolved())
    return { error: "This phone has a text waiting for a match. Check Attention before sending." };
  // Snapshot exact IDs. A new inbound text arriving while the provider is
  // processing this send must never be marked reviewed by that send.
  const acknowledged =
    smsRecipient && d.route.vendorId
      ? await db
          .select({ id: replies.id })
          .from(replies)
          .where(
            and(
              eq(replies.workOrderId, id),
              eq(replies.orgId, job.orgId),
              eq(replies.vendorId, d.route.vendorId),
              eq(replies.phone, smsRecipient),
              isNull(replies.reviewedAt),
            ),
          )
      : [];

  // Claim before I/O. Concurrent approvals, stale tabs and browser retries all
  // lose this comparison. A crash after claiming leaves a visible lock.
  d.state = "sending";
  d.at = at;
  log("Approved for sending", d);
  if (!(await write())) return stale;
  let outcome: Delivery = "uncertain";
  try {
    const [current] = await readOrders(db, id);
    if (!current || !valid(current, d) || (await unresolved()) || !(await ownerScope(session, db))) {
      delete state.draft;
      log("Stopped before sending. Review details again.");
      return (await write(revision + 1)) ? stale : { error: uncertain };
    }
    outcome = await send(d, current);
  } catch {
    outcome = "uncertain";
  }
  if (outcome === "uncertain") {
    d.state = "uncertain";
    log("Delivery unconfirmed", d);
  } else {
    delete state.draft;
    log(outcome === "sent" ? "Accepted by provider" : "Send failed", d);
    if (outcome === "sent")
      state.follow = {
        at: new Date(Date.now() + (job.input.priority === "urgent" ? 15 : 1440) * 60000).toISOString(),
        stamp: job.stamp,
      };
  }
  if (!(await write(revision + 1)) || outcome === "uncertain") return { error: uncertain };
  if (outcome === "sent" && acknowledged.length) {
    await db
      .update(replies)
      .set({ reviewedAt: new Date(), resolvedBy: scope.ownerId })
      .where(
        and(
          inArray(
            replies.id,
            acknowledged.map((m) => m.id),
          ),
          isNull(replies.reviewedAt),
        ),
      );
  }
  return outcome === "sent"
    ? { notice: "Provider accepted the message. Check Attention for any other replies." }
    : { error: "The provider declined the message. Review again before retrying." };
}
