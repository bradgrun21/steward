import { eventsEnabled } from "./events-switch";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CleaningDay, Organization, Vendor, WorkOrder } from "@/db/schema";
import { loadDay } from "./cleaning";
import { vendorByListToken } from "./visit";

const { vendorContacts, vendors, workOrders, organizations, jobTechs } = schema;

// The people a vendor has saved for their own business, from any link we send
// them. The same list shows on every link that vendor gets, so they add someone
// once and tick a box after that.

export const MAX_TEAM = 25;

/** v = one job, visit = the vendor's whole list, c = a day's cleaning list */
export type TeamKind = "v" | "visit" | "c";
export const TEAM_KINDS: TeamKind[] = eventsEnabled ? ["v", "visit", "c"] : ["v", "visit"];

export type TeamMember = { id: string; first: string; last: string; phone: string; has: boolean };

export type TeamLink = { kind: TeamKind; token: string; org: Organization; vendor: Vendor; wo?: WorkOrder; day?: CleaningDay };

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

/** Who the link belongs to. The secret token in the link is the only credential. */
export async function teamLink(kind: TeamKind, token: string): Promise<TeamLink | null> {
  if (!TEAM_KINDS.includes(kind) || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const db = await getDb();
  if (kind === "v") {
    const [row] = await db
      .select({ wo: workOrders, vendor: vendors, org: organizations })
      .from(workOrders)
      .innerJoin(vendors, eq(vendors.id, workOrders.vendorId))
      .innerJoin(organizations, eq(organizations.id, workOrders.orgId))
      .where(eq(workOrders.vendorToken, token))
      .limit(1);
    if (!row || row.wo.status === "done" || row.wo.status === "cancelled") return null;
    return { kind, token, ...row };
  }
  if (kind === "visit") {
    const row = await vendorByListToken(token);
    return row ? { kind, token, ...row } : null;
  }
  const found = await loadDay(token);
  const vendorId = found?.org.cleaning.vendorId;
  if (!found || !vendorId) return null;
  const [vendor] = await db.select().from(vendors).where(and(eq(vendors.id, vendorId), eq(vendors.orgId, found.org.id)));
  return vendor ? { kind, token, org: found.org, vendor, day: found.row } : null;
}

/** The vendor's saved people. On a job link, `has` says who was already sent that job. */
export async function teamFor(vendor: Vendor, workOrderId?: string): Promise<TeamMember[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(vendorContacts)
    .where(and(eq(vendorContacts.vendorId, vendor.id), eq(vendorContacts.orgId, vendor.orgId), isNotNull(vendorContacts.textOkAt)))
    .orderBy(asc(vendorContacts.name));
  const sent = workOrderId ? await db.select({ phone: jobTechs.phone }).from(jobTechs).where(eq(jobTechs.workOrderId, workOrderId)) : [];
  const got = new Set(sent.map((s) => digits(s.phone)));
  return rows
    .filter((r) => digits(r.phone).length === 10)
    .map((r) => {
      const [first, ...rest] = r.name.trim().split(/\s+/);
      return { id: r.id, first: first ?? "", last: rest.join(" "), phone: digits(r.phone), has: got.has(digits(r.phone)) };
    });
}
