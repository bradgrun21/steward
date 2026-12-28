import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { ACTIVE_STATUSES } from "./constants";
import { toE164 } from "./sms";

export type ReplyCandidate = {
  id: string;
  orgId: string;
  org: string;
  number: number;
  title: string;
  vendorId: string;
  vendor: string;
  techId: string | null;
};

type Resolution = { candidates: ReplyCandidate[]; match: ReplyCandidate | null; reason: string };
const {
  workOrders: w,
  vendors: v,
  organizations: o,
  smsMessages: s,
  jobTechs: t,
  users: u,
  workOrderEvents: e,
} = schema;
const fields = {
  id: w.id,
  orgId: w.orgId,
  org: o.name,
  number: w.number,
  title: w.title,
  vendorId: v.id,
  vendor: v.name,
  active: v.active,
  phone: v.phone,
  assigned: w.vendorId,
  dispatchedAt: w.dispatchedAt,
  vendorStatus: w.vendorStatus,
  status: w.status,
  approval: w.approvalStatus,
  asana: w.asanaItemId,
};

// Use the technician reply window from job-techs.ts for inquiries too.
// A current assignment itself has no time limit.
const replyWindow = 21 * 24 * 60 * 60 * 1000;

export function references(body: string) {
  const numbers = new Set<number>();
  for (const m of body.matchAll(
    /(?:#|\b(?:w[./]?o\.?|work[ -]?order|job)\s*(?:no\.?|number)?\s*[:#-]?)\s*(\d+)/gi,
  )) {
    // A PO or invoice number is not sufficient to pick between two clients.
    if (/\b(?:invoice|quote|estimate|po|unit|suite|part)\s*$/i.test(body.slice(0, m.index))) return null;
    const number = Number(m[1]);
    // Never use a partial identifier, a range or an out-of-range Postgres integer.
    const rest = body.slice(m.index + m[0].length);
    if (
      !number ||
      number > 2147483647 ||
      /^(?:[\p{L}\p{N}_]|[-/][\p{L}\p{N}]|\s*(?:[-/.,]|and|or|&)\s*\d)/iu.test(rest)
    )
      return null;
    numbers.add(number);
  }
  return numbers;
}

/** Private, read-only lookup across tenants. A reference can narrow the jobs
 * associated with this number, never introduce a job from another account. */
export async function replyMatch(db: DB, phone: string, body: string): Promise<Resolution> {
  if (!/^\+1\d{10}$/.test(phone)) return { candidates: [], match: null, reason: "Invalid sender number." };
  const digits = phone.slice(1),
    now = new Date(),
    since = new Date(+now - replyWindow);
  const refs = references(body);
  const reference = refs?.size === 1 ? [...refs][0] : null;
  const samePhone = (column: typeof v.phone | typeof u.phone) =>
    sql`regexp_replace(${column}, '[^0-9]', '', 'g') in (${digits}, ${digits.slice(1)})`;

  const [assignments, inquiries, techs, accounts] = await Promise.all([
    db
      .select(fields)
      .from(v)
      .innerJoin(w, and(eq(w.orgId, v.orgId), eq(w.vendorId, v.id)))
      .innerJoin(o, eq(o.id, w.orgId))
      .where(
        and(
          samePhone(v.phone),
          or(inArray(w.status, ACTIVE_STATUSES), reference ? eq(w.number, reference) : undefined),
        ),
      ),
    db
      .select({
        ...fields,
        // Recall clears the assignment. An earlier dispatch must not become
        // evidence for an unassigned inquiry when its vendor link is revoked.
        recalled: sql<boolean>`exists (
        select 1 from ${e} where ${e.orgId} = ${s.orgId} and ${e.workOrderId} = ${s.workOrderId}
          and ${e.type} = 'vendor' and ${e.body} like 'Recalled from the vendor%' and ${e.createdAt} >= ${s.createdAt}
      )`,
      })
      .from(s)
      .innerJoin(w, and(eq(w.orgId, s.orgId), eq(w.id, s.workOrderId)))
      .innerJoin(v, and(eq(v.orgId, s.orgId), eq(v.id, s.vendorId)))
      .innerJoin(o, eq(o.id, w.orgId))
      .where(
        and(
          eq(s.phone, digits),
          eq(s.direction, "out"),
          eq(s.failed, false),
          isNull(s.error),
          gte(s.createdAt, since),
          lte(s.createdAt, now),
        ),
      ),
    db
      .select({ ...fields, techId: t.id, listed: t.createdAt })
      .from(t)
      .innerJoin(w, and(eq(w.orgId, t.orgId), eq(w.id, t.workOrderId)))
      .innerJoin(v, and(eq(v.orgId, t.orgId), eq(v.id, t.vendorId)))
      .innerJoin(o, eq(o.id, w.orgId))
      .where(and(eq(t.phone, digits), gte(t.createdAt, since), lte(t.createdAt, now))),
    db
      .select({ id: u.id })
      .from(u)
      .where(and(eq(u.active, true), samePhone(u.phone)))
      .limit(1),
  ]);

  const possible = new Map<string, ReplyCandidate>();
  const conflicts = new Map<string, number>();
  function consider(row: (typeof assignments)[number], techId: string | null, valid: boolean) {
    const { id, orgId, org, number, title, vendorId, vendor } = row;
    const key = [id, vendorId, techId].join(":");
    if (
      !valid ||
      !row.active ||
      row.asana ||
      row.vendorStatus === "declined" ||
      !["approved", "not_required"].includes(row.approval) ||
      !["open", "in_progress"].includes(row.status)
    ) {
      conflicts.set(key, number);
      return;
    }
    possible.set(key, { id, orgId, org, number, title, vendorId, vendor, techId });
  }
  for (const row of assignments) consider(row, null, true);
  for (const row of inquiries) {
    const eligible = row.assigned === row.vendorId || (!row.assigned && !row.vendorStatus && !row.recalled);
    consider(row, null, eligible && toE164(row.phone) === phone);
  }
  for (const row of techs) {
    consider(
      row,
      row.techId,
      row.assigned === row.vendorId && (!row.dispatchedAt || row.listed >= row.dispatchedAt),
    );
  }

  const candidates = [...possible.values()].sort(
    (a, b) => a.org.localeCompare(b.org) || a.number - b.number || a.id.localeCompare(b.id),
  );
  const hold = (reason: string): Resolution => ({ candidates, match: null, reason });
  if (accounts.length) return hold("This number also belongs to a Steward user.");
  if (!refs || refs.size > 1) return hold("The work order reference is unclear or mentions multiple jobs.");
  if ([...conflicts].some(([key, n]) => !possible.has(key) && (!reference || n === reference)))
    return hold("This number is linked to a closed, reassigned or unavailable job.");
  const eligible = reference ? candidates.filter((c) => c.number === reference) : candidates;
  if (!eligible.length)
    return hold(
      reference ? "That work order number does not match an eligible job." : "No eligible job for this number.",
    );
  if (eligible.length !== 1) return hold("Multiple jobs or contractor contacts match this number.");
  return {
    candidates,
    match: eligible[0],
    reason: reference ? "Unique work order reference." : "One eligible job for this number.",
  };
}
