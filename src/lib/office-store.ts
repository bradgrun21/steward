import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ACTIVE_STATUSES } from "./constants";
import { addDays } from "./dates";
import { checkVisit, type OfficeConflict } from "./office-conflicts";
import { emptyHours, type OfficeHours } from "./office-hours";
import { vendorVisits } from "./office-visits";

const { officeHours: h, officeReviews: r, locations: l, assets: a, pmTasks: t, workOrders: w, vendors: v } = schema;
type Review = typeof r.$inferSelect;
export type ReviewRow = OfficeConflict & { state: Review["state"] | null; updatedAt: Date | null };

export async function readSchedule(orgId: string) {
  const db = await getDb();
  const [current] = await db.select({ settings: h.settings, revision: h.revision }).from(h).where(eq(h.orgId, orgId));
  // Bind even a brand-new form to the client whose hours it was opened on.
  return current ?? { settings: emptyHours(), revision: orgId };
}

export async function writeSchedule(orgId: string, revision: string, settings: OfficeHours) {
  const db = await getDb();
  const returning = { revision: h.revision };
  const saved = revision === orgId
    ? await db.insert(h).values({ orgId, settings, revision: randomUUID() }).onConflictDoNothing().returning(returning)
    : await db.update(h).set({ revision: randomUUID(), settings })
        .where(and(eq(h.orgId, orgId), eq(h.revision, revision))).returning(returning);
  return saved.length === 1;
}

export async function officeSites(orgId: string) {
  const db = await getDb();
  return db.select({ id: l.id, name: l.name }).from(l)
    .where(and(eq(l.orgId, orgId), isNull(l.parentId))).orderBy(asc(l.name));
}

export async function officeConflicts(orgId: string, today: string, days = 30, futureChanges = true,
  schedule?: Awaited<ReturnType<typeof readSchedule>>): Promise<ReviewRow[]> {
  const { settings } = schedule ?? await readSchedule(orgId);
  const until = addDays(today, days - 1);
  const changes = settings.changes.filter(c => c.through >= today && (futureChanges || c.from <= until));
  if (!changes.length && !Object.values(settings.weeks).some(week => week.some(Boolean))) return [];
  const through = futureChanges ? changes.reduce((d, c) => c.through > d ? c.through : d, until) : until;
  const db = await getDb();
  const [tasks, orders, locations, assets, vendors, reviews] = await Promise.all([
    db.select({ id: t.id, title: t.title, active: t.active, locationId: t.locationId, assetId: t.assetId,
      vendorId: t.vendorId, nextDueDate: t.nextDueDate, intervalUnit: t.intervalUnit, intervalValue: t.intervalValue })
      .from(t).where(and(eq(t.orgId, orgId), eq(t.active, true))),
    db.select({ id: w.id, title: w.title, vendorId: w.vendorId, locationId: w.locationId, assetId: w.assetId,
      pmTaskId: w.pmTaskId, scheduledFor: w.scheduledFor, dueDate: w.dueDate, status: w.status,
      approvalStatus: w.approvalStatus, vendorStatus: w.vendorStatus }).from(w)
      .where(and(eq(w.orgId, orgId), or(
        and(isNotNull(w.pmTaskId), or(inArray(w.status, ACTIVE_STATUSES), and(gte(w.dueDate, today), lte(w.dueDate, through)))),
        and(gte(w.scheduledFor, today), lte(w.scheduledFor, through + "T99")),
      ))),
    db.select({ id: l.id, name: l.name, parentId: l.parentId }).from(l).where(eq(l.orgId, orgId)),
    db.select({ id: a.id, locationId: a.locationId }).from(a).where(and(eq(a.orgId, orgId), isNotNull(a.locationId))),
    db.select({ id: v.id, name: v.name, email: v.email, phone: v.phone }).from(v)
      .where(and(eq(v.orgId, orgId), eq(v.active, true))),
    db.select({ key: r.key, state: r.state, updatedAt: r.updatedAt }).from(r)
      .where(and(eq(r.orgId, orgId), gte(r.day, today), lte(r.day, through))),
  ]);

  const contacts = new Map(vendors.map(vendor => [vendor.id, vendor]));
  const sites = new Map(locations.filter(loc => !loc.parentId).map(loc => [loc.id, loc.name]));
  const parents = new Map(locations.map(loc => [loc.id, loc.parentId ?? loc.id]));
  const assetLocations = new Map(assets.map(asset => [asset.id, asset.locationId]));
  const history = new Map(reviews.map(review => [review.key, review]));
  const result: ReviewRow[] = [];
  for (const visit of vendorVisits(tasks, orders, today, through)) {
    const vendor = contacts.get(visit.vendorId);
    if (!vendor) continue;
    const location = visit.locationId ?? assetLocations.get(visit.assetId ?? "");
    const site = parents.get(location ?? "") ?? "";
    const day = visit.at.slice(0, 10);
    if (day > until && !changes.some(c => (!c.site || !site || c.site === site) && c.from <= day && c.through >= day)) continue;
    const row = checkVisit(orgId, settings, visit, vendor, site, sites);
    if (!row) continue;
    const review = history.get(row.key);
    result.push({ ...row, state: review?.state ?? null, updatedAt: review?.updatedAt ?? null });
  }
  return result;
}

export function needsReview(row: Pick<ReviewRow, "state">) {
  return !row.state || row.state === "sending" || row.state === "uncertain";
}

// One shared claim for manual follow-up and delivery. Even two simultaneous
// approvals may only contact the provider once. Never retry ambiguous attempts.
export async function setReview(orgId: string, actor: string, row: Pick<ReviewRow, "key" | "at">,
  action: "contacted" | "access" | "undo" | "verified" | "sending") {
  const db = await getDb();
  const target = and(eq(r.orgId, orgId), eq(r.key, row.key));
  const returning = { key: r.key };
  if (action === "undo") {
    const deleted = await db.delete(r).where(and(target, inArray(r.state, ["contacted", "access"]))).returning(returning);
    return deleted.length === 1;
  }
  if (action === "verified") {
    const updated = await db.update(r).set({ state: action, actor, updatedAt: new Date() })
      .where(and(target, inArray(r.state, ["sending", "uncertain"]))).returning(returning);
    return updated.length === 1;
  }
  const inserted = await db.insert(r).values({ orgId, actor, key: row.key, day: row.at.slice(0, 10), state: action })
    .onConflictDoNothing().returning(returning);
  return inserted.length === 1;
}

export async function finishReview(orgId: string, key: string, state: "sent" | "failed" | "uncertain") {
  const db = await getDb();
  const pending = and(eq(r.orgId, orgId), eq(r.key, key), eq(r.state, "sending"));
  if (state === "failed") await db.delete(r).where(pending);
  else await db.update(r).set({ state, updatedAt: new Date() }).where(pending);
}
