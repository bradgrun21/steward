import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DB } from "@/db";
import type { Session } from "./auth";
import { todayIn } from "./dates";
import {
  businessContact,
  decisionFor,
  leadNumbers,
  leadEmails,
  finalStage,
  messageCopy,
  outcomes,
  review,
  tracking,
  type Lead,
  type Review,
  type Touch,
  type Tracking,
} from "./owner-model";
import { ownerBook, savedCard, saveRecord } from "./owner-store";

const emailFrom = () => process.env.EMAIL_FROM?.trim() || "";
export type Delivery = "accepted" | "failed" | "uncertain";

async function deliver(copy: Review): Promise<Delivery> {
  // Use the immutable, claimed message only. No automatic retry, batch, tenant
  // outbox, notifications or logging of recipients / provider responses.
  if (!process.env.RESEND_API_KEY || copy.sender !== emailFrom() || copy.channel !== "Email") return "failed";
  try {
    const result = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + process.env.RESEND_API_KEY,
        "Idempotency-Key": "owner/" + copy.token,
      },
      body: JSON.stringify({
        from: copy.sender,
        to: [copy.to],
        ...(copy.cc.length ? { cc: copy.cc } : {}),
        subject: copy.subject,
        text: copy.body,
      }),
    });
    if (result.ok) return "accepted";
    return result.status >= 500 || [408, 409].includes(result.status) ? "uncertain" : "failed";
  } catch {
    return "uncertain";
  }
}

const input = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("contact"), details: businessContact, checked: z.boolean() }),
  z.object({ mode: z.literal("call"), outcome: z.enum(outcomes), next: z.iso.date().or(z.literal("")),
    line: z.enum(["saved", "direct", "office"]).optional() }),
  z.object({
    mode: z.literal("review"),
    channel: z.enum(["Email", "Text"]),
    subject: z.string().max(180),
    body: z.string().max(1800),
  }),
  z.object({ mode: z.literal("cancel") }),
  z.object({ mode: z.literal("restore") }),
  z.object({ mode: z.literal("resolve"), verified: z.literal(true) }),
  z.object({ mode: z.literal("approve"), token: z.uuid(), approved: z.literal(true), permission: z.literal(true) }),
]);
export type OutreachInput = z.infer<typeof input>;
export type OutreachResult = { error?: string; notice?: string; text?: { phone: string; body: string } };
const stale = { error: "This lead changed. Refresh and review it again." };
function logged(l: Lead, entry: Touch) {
  return [entry, ...(l.history ?? [])].slice(0, 100);
}
const normalized = (n: string) => n.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
function isSuppressed(l: Lead, leads: Lead[], channel: "Email" | "Text") {
  return leads.some(
    (other) =>
      other.blocked &&
      (channel === "Email"
        ? [l.email, ...l.cc].some(mail => leadEmails(other).includes(mail.toLowerCase()))
        : leadNumbers(l).some(number => leadNumbers(other).includes(number))),
  );
}

// A revision is consumed atomically before any delivery. Browser requests
// cannot supply recipients, message text or a sender at approval time.
export async function changeLead(
  db: DB,
  session: Session | null,
  id: string,
  revision: number,
  raw: unknown,
  send = deliver,
): Promise<OutreachResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { error: "Check the fields and confirm permission before approval." };
  const action = parsed.data;
  const { leads } = await ownerBook(db, session);
  const lead = leads.find((l) => l.id === id);
  if (!lead || lead.revision !== revision) return stale;
  const l = lead;
  const now = new Date().toISOString();
  const day = todayIn("America/Chicago");
  const draft = l.review;
  async function write(changes: Partial<Tracking>, rev = revision) {
    return saveRecord(db, session, "lead:" + id, rev, {
      card: savedCard(l),
      progress: tracking.parse({ ...l, ...changes }),
    });
  }
  async function commit(changes: Partial<Tracking>, notice: string) {
    return (await write(changes)) ? { notice } : stale;
  }
  if (draft && draft.state !== "Review") {
    if (action.mode !== "resolve" || (draft.state === "Sending" && Date.now() - Date.parse(draft.at) < 60000))
      return { error: "Check your email delivery log before continuing. An earlier send may have succeeded." };
    return commit(
      {
        review: undefined,
        history: logged(l, { at: now, action: "Cleared after check", to: draft.to, message: messageCopy.parse(draft) }),
      },
      "Cleared. No retry was sent.",
    );
  }
  if (action.mode === "restore" && l.blocked)
    return commit({ blocked: false, review: undefined }, "Contact block removed.");
  if (action.mode === "cancel") return commit({ review: undefined }, "Draft discarded.");
  if (l.blocked) return { error: "Marked do not contact." };
  if (action.mode === "contact") {
    const details = { ...action.details, verifiedOn: action.checked ? day : "" };
    if (!details.phone && !details.email && !l.portal) return { error: "Keep at least one contact route." };
    if (action.checked && !details.source) return { error: "Link the source before marking the contact checked." };
    return commit({ researched: details, review: undefined }, "Contact saved. Review any new message separately.");
  }
  if (finalStage(l.stage)) return { error: "Reopen this lead first." };
  if (action.mode === "call") {
    const blocked = action.outcome === "Do not contact";
    const number = action.line && action.line !== "saved" ? decisionFor(l)?.[action.line] : l.phone;
    if (!blocked && (!number || isSuppressed(l, leads, "Text")))
      return { error: "Check this number and contact restrictions." };
    return commit(
      {
        blocked,
        review: undefined,
        stage:
          action.outcome === "Walkthrough booked"
            ? "Walkthrough"
            : !blocked && l.stage === "New"
              ? "Contacted"
              : l.stage,
        next: blocked ? "" : action.next,
        history: logged(l, { at: now, action: action.outcome, to: number || l.phone || l.email }),
      },
      blocked ? "Do not contact saved." : "Call logged.",
    );
  }
  if (action.mode === "review") {
    const mail = action.channel === "Email";
    if (isSuppressed(l, leads, action.channel)) return { error: "A recipient has a do not contact flag." };
    if (mail && (!emailFrom() || !process.env.RESEND_API_KEY)) return { error: "Email is not configured." };
    if (mail ? !l.email || !action.subject.trim() : !/^\d{10}$/.test(normalized(l.phone)))
      return { error: "Check your saved contact and subject." };
    const next = review.safeParse({
      state: "Review",
      channel: action.channel,
      token: randomUUID(),
      at: now,
      to: mail ? l.email : l.phone,
      sender: mail ? emailFrom() : "Your phone",
      cc: mail ? l.cc : [],
      subject: mail ? action.subject : "",
      body: action.body,
    });
    if (!next.success || (!mail && next.data.body.length > 480))
      return { error: "Check the message length and enter a one-line subject for email." };
    return commit({ review: next.data }, "Saved for approval. Nothing sent.");
  }
  if (action.mode !== "approve" || !draft || draft.token !== action.token) return stale;
  const email = draft.channel === "Email";
  if (
    draft.to !== (email ? l.email : l.phone) ||
    isSuppressed(l, leads, draft.channel) ||
    (email &&
      (draft.sender !== emailFrom() ||
        !process.env.RESEND_API_KEY ||
        JSON.stringify(l.cc) !== JSON.stringify(draft.cc)))
  )
    return { error: "Recipient, permission or sender changed. Review again." };
  if (!email) {
    if (
      !(await write({
        review: undefined,
        history: logged(l, { at: now, action: "Text approved", to: draft.to, message: messageCopy.parse(draft) }),
      }))
    )
      return stale;
    return { notice: "Approved. Finish in Messages.", text: { phone: "+1" + normalized(draft.to), body: draft.body } };
  }
  const claimed: Review = { ...draft, at: now, state: "Sending" };
  if (!(await write({ review: claimed }))) return stale;
  const outcome = await send(claimed).catch(() => "uncertain" as const);
  const accepted = outcome === "accepted",
    unknown = outcome === "uncertain";
  const history = logged(l, {
    at: now,
    action: accepted ? "Email accepted" : unknown ? "Email uncertain" : "Email failed",
    to: draft.to,
    message: messageCopy.parse(draft),
  });
  const saved = await write(
    {
      stage: accepted && l.stage === "New" ? "Contacted" : l.stage,
      review: unknown ? { ...claimed, state: "Uncertain" } : undefined,
      history,
    },
    revision + 1,
  );
  if (!saved || unknown) return { error: "Delivery uncertain. Check Resend before creating another message." };
  return accepted
    ? { notice: "Email accepted by Resend." }
    : { error: "Email rejected. Check the address before drafting again." };
}
