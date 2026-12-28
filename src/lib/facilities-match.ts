import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type DB } from "@/db";
import { facilitiesDirectory } from "./facilities-team";
import { references } from "./reply-match";
import { toE164 } from "./sms";

export type FacilityCandidate = {
  id: string;
  orgId: string;
  org: string;
  number: number;
  title: string;
  userId: string | null;
  name: string;
};

type Resolution = { candidates: FacilityCandidate[]; match: FacilityCandidate | null; reason: string };
const {
  ownerRecords: r,
  ownerBinding: b,
  workOrders: w,
  assets: a,
  organizations: o,
  users: u,
  smsMessages: s,
} = schema;
const owner = alias(u, "operations_owner");
const windowMs = 21 * 86400000; // Same reply window as vendor inquiries.

// Look at the body the owner actually sent, including edits and older wording.
// A request for availability, a fee, or a generic update isn't a verification request.
function asksForVerification(body: string) {
  const text = body.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return text
    .split(/[.!\n]+/)
    .some(
      (sentence) =>
        /\?|\b(?:confirm|verify|check|let (?:me|us) know|confirmar|verifica\w*)\b/.test(sentence) &&
        /\b(?:resolved|fixed|repaired|completed?|done|working|cooling|restored|back to normal|resuelt[oa]|funciona(?:ndo)?|reparad[oa]|terminad[oa])\b/.test(
          sentence,
        ) &&
        !/\b(?:you|they|we|staff|team|crew|tech|technician) (?:are |will be )?working\b/.test(sentence),
    );
}

const entry = z.object({
  at: z.iso.datetime(),
  note: z.string(),
  copy: z.object({
    route: z.object({
      id: z.string().optional(),
      role: z.literal("facilities"),
      channel: z.literal("sms"),
      recipient: z.string(),
      userId: z.string().nullable(),
      vendorId: z.null(),
    }),
    text: z.string(),
    body: z.string().min(1),
  }),
});

function approvedRequest(
  content: unknown,
  phone: string,
  message: string,
  userId: string | null,
  number: number,
  since: Date,
  until: Date,
) {
  const record = z.object({ history: z.array(z.unknown()) }).safeParse(content);
  if (!record.success) return null;
  const { history } = record.data;
  const matches = (value: unknown, note: string) => {
    const item = entry.safeParse(value);
    if (!item.success || item.data.note !== note) return null;
    const { at, copy } = item.data;
    const refs = references(copy.body);
    const valid =
      Date.parse(at) >= +since &&
      Date.parse(at) <= +until &&
      copy.route.recipient === phone &&
      copy.route.userId === userId &&
      refs !== null &&
      (!refs.size || (refs.size === 1 && refs.has(number))) &&
      copy.text === message &&
      message.includes(copy.body) &&
      asksForVerification(copy.body);
    if (!valid) return null;
    // Only reporter requests predate route IDs. Never grant a team member
    // access by repurposing a former reporter's approval (or vice versa).
    if (userId && copy.route.id === "team:" + userId + ":sms") return "team";
    if (copy.route.id === undefined || copy.route.id === (userId ?? "reporter") + ":sms") return "reporter";
    return null;
  };
  // The private single-use send claim logs these two entries in reverse order.
  for (const [i, item] of history.entries()) {
    const route = matches(item, "Accepted by provider");
    if (route && route === matches(history[i + 1], "Approved for sending")) return route;
  }
  return null;
}

/** Server-side lookup for an inbound verification. Only the signed inbound handler
 * and private owner review may call this. Never infer the client from the last SMS. */
export async function facilitiesMatch(
  db: DB,
  phone: string,
  body: string,
  asOf = new Date(),
): Promise<Resolution> {
  const candidates: FacilityCandidate[] = [];
  const hold = (reason: string): Resolution => ({ candidates, match: null, reason });
  if (!/^\+1\d{10}$/.test(phone) || !Number.isFinite(+asOf)) return hold("Invalid sender or receipt time.");
  const until = new Date(Math.min(Date.now(), +asOf));
  const since = new Date(+until - windowMs);
  const digits = phone.slice(1);
  const messages = await db
    .select({
      id: w.id,
      orgId: w.orgId,
      org: o.name,
      number: w.number,
      title: w.title,
      status: w.status,
      approval: w.approvalStatus,
      asana: w.asanaItemId,
      dispatched: w.dispatchedAt,
      source: w.source,
      contact: w.reporterContact,
      consent: w.reporterSmsConsent,
      reporter: w.reporterName,
      email: w.reporterEmail,
      creatorId: w.createdById,
      assigned: w.assignedToId,
      locationId: w.locationId,
      assetLocation: a.locationId,
      accountEmail: u.email,
      name: u.name,
      phone: u.phone,
      consentAt: u.smsConsentAt,
      sent: s.createdAt,
      message: s.body,
      userId: s.userId,
      record: r.content,
    })
    .from(s)
    .innerJoin(w, and(eq(w.id, s.workOrderId), eq(w.orgId, s.orgId)))
    .innerJoin(o, eq(o.id, w.orgId))
    .leftJoin(u, and(eq(u.id, s.userId), eq(u.orgId, w.orgId), eq(u.active, true)))
    .leftJoin(a, and(eq(a.id, w.assetId), eq(a.orgId, w.orgId)))
    .innerJoin(r, eq(r.key, sql`'ops:' || ${w.id}::text`))
    .innerJoin(b, and(eq(b.ownerId, r.ownerId), eq(b.orgId, r.orgId)))
    .innerJoin(
      owner,
      and(
        eq(owner.id, b.ownerId),
        eq(owner.orgId, b.orgId),
        eq(owner.active, true),
        eq(owner.siteAdmin, true),
        eq(owner.role, "admin"),
      ),
    )
    .where(
      and(
        eq(s.direction, "out"),
        eq(s.phone, digits),
        isNull(s.vendorId),
        eq(s.failed, false),
        isNull(s.error),
        gte(s.createdAt, since),
        lte(s.createdAt, until),
      ),
    );

  const conflicts = new Map<string, number>();
  const requests = messages.flatMap((m) => {
    const route = approvedRequest(m.record, phone, m.message, m.userId, m.number, since, until);
    return route ? [{ ...m, route }] : [];
  });
  const orgs = [...new Set(requests.filter((m) => m.route === "team").map((m) => m.orgId))];
  const directory = orgs.length ? await facilitiesDirectory(db, orgs) : null;
  for (const m of requests) {
    const { id, orgId, org, number, title, userId } = m;
    // Mirror the Facilities routes in ops-data, including public consent and
    // current account identity. An old approved message cannot transfer access.
    const contact = m.source === "public" ? m.contact?.trim() : null;
    const identity = m.route === "team"
      ? directory?.routes(orgId, directory.location(orgId, m.locationId ?? m.assetLocation).site, m.assigned)
          .some((p) => p.id === userId && p.phone === phone)
      : !contact && m.creatorId === userId &&
          (!m.email || m.email.toLowerCase() === m.accountEmail?.toLowerCase());
    const eligible = userId
      ? identity && m.consentAt && m.consentAt <= m.sent && toE164(m.phone) === phone
      : m.consent && contact && /^[+() .0-9-]+$/.test(contact) && toE164(contact) === phone;
    if (
      !eligible ||
      m.asana ||
      (m.dispatched && m.dispatched > m.sent) ||
      !["open", "in_progress"].includes(m.status) ||
      !["approved", "not_required"].includes(m.approval)
    ) {
      conflicts.set(id, number);
      continue;
    }
    if (!candidates.some((c) => c.id === id)) {
      candidates.push({
        id,
        orgId,
        org,
        number,
        title,
        userId,
        name: (userId ? m.name : m.reporter) || "Reporter",
      });
    }
  }
  candidates.sort((a, b) => a.org.localeCompare(b.org) || a.number - b.number || a.id.localeCompare(b.id));
  const refs = references(body);
  if (!refs || refs.size > 1) return hold("The verification mentions an unclear work order number.");
  const eligible = candidates.filter((c) => !refs.size || refs.has(c.number));
  if (!eligible.length) return hold("No matching facilities verification request.");
  if (eligible.length !== 1) return hold("Multiple facilities verification requests match this reply.");
  for (const [id, number] of conflicts) {
    if (id !== eligible[0].id && (!refs.size || refs.has(number))) {
      return hold("Another verification request for this number is no longer active.");
    }
  }
  const [other] = await db
    .select({ id: u.id })
    .from(u)
    .where(
      and(
        eq(u.active, true),
        sql`regexp_replace(${u.phone}, '[^0-9]', '', 'g') in (${digits}, ${digits.slice(1)})`,
        eligible[0].userId ? sql`${u.id} <> ${eligible[0].userId}` : undefined,
      ),
    )
    .limit(1);
  if (other) return hold("This number is also on another Steward account.");
  return {
    candidates,
    match: eligible[0],
    reason: "Matched a recent approved facilities verification request.",
  };
}
