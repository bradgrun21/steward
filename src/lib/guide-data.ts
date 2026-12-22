import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type DB } from "@/db";
import { guideDraft, targetRef, type Guide, type GuideTarget, type TargetRef } from "./guides";
import type { inventoryScope } from "./inventory";

type Scope = NonNullable<ReturnType<typeof inventoryScope>>;
const { assets, locations, facilityGuides: g, users } = schema;
const reviewer = alias(users, "reviewer");

// Walk down from the verified campus roots. Orphans, circular links and rooms
// under a different campus never enter the equipment or guide queries.
async function guideLocations(db: DB, s: Scope) {
  const rows = await db.select({ id: locations.id, name: locations.name, parentId: locations.parentId })
    .from(locations).where(eq(locations.orgId, s.orgId)).orderBy(locations.name);
  const children = new Map<string, typeof rows>();
  const rooms = new Map<string, GuideTarget>();
  for (const row of rows) {
    if (row.parentId) {
      const list = children.get(row.parentId) ?? [];
      list.push(row);
      children.set(row.parentId, list);
      continue;
    }
    const root = s.buildings.find(b => b.id === row.id);
    if (root) rooms.set(row.id, { type: "location", id: row.id, name: row.name, context: root.campus,
      buildingId: row.id, locationId: row.id });
  }
  if (rooms.size !== s.buildings.length) return new Map<string, GuideTarget>();
  // Map iteration includes newly appended children, including nested rooms.
  for (const parent of rooms.values()) {
    for (const row of children.get(parent.id) ?? []) {
      rooms.set(row.id, { type: "location", id: row.id, name: row.name,
        context: [parent.context, parent.name].join(" · "), buildingId: parent.buildingId, locationId: row.id });
    }
  }
  return rooms;
}

export async function guideTargets(db: DB, s: Scope): Promise<GuideTarget[]> {
  const rooms = await guideLocations(db, s);
  if (!rooms.size) return [];
  const units = await db.select({ id: assets.id, name: assets.name, locationId: assets.locationId, code: assets.code })
    .from(assets).where(and(eq(assets.orgId, s.orgId), eq(assets.status, "active"),
      inArray(assets.locationId, [...rooms.keys()]))).orderBy(assets.name, assets.code);
  const targets = [...rooms.values()];
  for (const unit of units) {
    const room = rooms.get(unit.locationId!)!;
    targets.push({ type: "asset", id: unit.id, name: unit.name, locationId: room.id, buildingId: room.buildingId,
      context: [room.context, room.name, unit.code].join(" · ") });
  }
  return targets;
}

// Targets must come from guideTargets for this request, never a client payload.
export async function listGuides(db: DB, s: Scope, targets: GuideTarget[], id?: string): Promise<Guide[]> {
  if (id !== undefined && !z.uuid().safeParse(id).success) return [];
  const rooms = new Map<string, GuideTarget>(), units = new Map<string, GuideTarget>();
  for (const t of targets) {
    if (s.buildings.some(b => b.id === t.buildingId)) (t.type === "location" ? rooms : units).set(t.id, t);
  }
  if (!rooms.size && !units.size) return [];
  const rows = await db.select({
    id: g.id, state: g.state, draft: g.draft, replaces: g.replaces, locationId: g.locationId, assetId: g.assetId,
    author: users.name, reviewer: reviewer.name, reviewedAt: g.reviewedAt, createdAt: g.createdAt,
  }).from(g)
    .innerJoin(users, and(eq(users.orgId, s.orgId), eq(users.id, g.proposedBy)))
    .leftJoin(reviewer, and(eq(reviewer.orgId, s.orgId), eq(reviewer.id, g.reviewedBy)))
    .where(and(eq(g.orgId, s.orgId), id ? eq(g.id, id) : undefined,
      or(inArray(g.locationId, [...rooms.keys()]), inArray(g.assetId, [...units.keys()])),
      or(eq(g.state, "approved"), and(eq(g.state, "pending"), s.reviewer ? undefined : eq(g.proposedBy, s.userId)))))
    .orderBy(desc(g.createdAt));
  const result: Guide[] = [];
  for (const row of rows) {
    const target = row.locationId ? rooms.get(row.locationId) : units.get(row.assetId!);
    if (target && (row.state === "approved" || row.state === "pending")) {
      result.push({ id: row.id, target, draft: row.draft, state: row.state, replaces: row.replaces,
        author: row.author, reviewer: row.reviewer, updatedAt: (row.reviewedAt ?? row.createdAt).toISOString() });
    }
  }
  return result;
}

function belongsTo(s: Scope, target: TargetRef) {
  return and(eq(g.orgId, s.orgId), eq(target.type === "location" ? g.locationId : g.assetId, target.id));
}

// Serialize writes per room or unit and recheck its current assignment under
// lock. No draft can be attached or published after equipment is moved away.
async function lockTarget(db: DB, s: Scope, target: TargetRef) {
  const [locked] = target.type === "asset"
    ? await db.select({ locationId: assets.locationId }).from(assets)
      .where(and(eq(assets.orgId, s.orgId), eq(assets.id, target.id), eq(assets.status, "active"))).for("update")
    : await db.select({ locationId: locations.id }).from(locations)
      .where(and(eq(locations.orgId, s.orgId), eq(locations.id, target.id))).for("update");
  return !!locked?.locationId && (await guideLocations(db, s)).has(locked.locationId);
}

async function saveGuide(db: DB, s: Scope, target: TargetRef, draft: unknown, replaces: string | null, publish: boolean) {
  const parsed = guideDraft.safeParse(draft);
  if (!parsed.success || !targetRef.safeParse(target).success || !z.uuid().nullable().safeParse(replaces).success) return null;
  return db.transaction(async tx => {
    if (!await lockTarget(tx, s, target)) return null;
    if (replaces) {
      const [prior] = await tx.select({ id: g.id }).from(g)
        .where(and(belongsTo(s, target), eq(g.id, replaces), eq(g.state, "approved")));
      if (!prior) return null;
    }
    const [duplicate] = await tx.select({ id: g.id }).from(g).where(and(belongsTo(s, target),
      inArray(g.state, ["pending", "approved"]), eq(g.draft, parsed.data))).limit(1);
    if (duplicate) return null;
    const now = new Date();
    if (publish && replaces) {
      const [archived] = await tx.update(g).set({ state: "archived", archivedBy: s.userId, archivedAt: now })
        .where(and(belongsTo(s, target), eq(g.id, replaces), eq(g.state, "approved"))).returning({ id: g.id });
      if (!archived) return null;
    }
    const [saved] = await tx.insert(g).values({ orgId: s.orgId, proposedBy: s.userId, draft: parsed.data, replaces,
      ...(publish ? { state: "approved" as const, reviewedBy: s.userId, reviewedAt: now } : {}),
      locationId: target.type === "location" ? target.id : null, assetId: target.type === "asset" ? target.id : null }).returning({id:g.id});
    return saved.id;
  });
}

export async function proposeGuide(db: DB, s: Scope, target: TargetRef, draft: unknown, replaces: string | null) {
  return !!await saveGuide(db, s, target, draft, replaces, false);
}

// A designated reviewer can explicitly approve their own preview in one transaction.
export async function publishPreview(db: DB, s: Scope, target: TargetRef, draft: unknown, replaces: string | null) {
  if (!s.reviewer) return null;
  return saveGuide(db, s, target, draft, replaces, true);
}

// These entries can only link to the existing asset editor. Until assigned, they are never guide targets.
export async function unassignedEquipment(db: DB, s: Scope) {
  if (!s.reviewer) return [];
  return db.select({id:assets.id, name:assets.name, code:assets.code}).from(assets)
    .where(and(eq(assets.orgId, s.orgId), eq(assets.status, "active"), isNull(assets.locationId)))
    .orderBy(assets.name, assets.code);
}

export async function reviewGuide(db: DB, s: Scope, id: string, decision: "approved" | "rejected" | "archived") {
  if (!s.reviewer || !z.uuid().safeParse(id).success || !["approved", "rejected", "archived"].includes(decision)) return false;
  return db.transaction(async tx => {
    const current = and(eq(g.orgId, s.orgId), eq(g.id, id), eq(g.state, decision === "archived" ? "approved" : "pending"));
    const [row] = await tx.select({ locationId: g.locationId, assetId: g.assetId, replaces: g.replaces })
      .from(g).where(current);
    if (!row) return false;
    const target: TargetRef = row.locationId ? { type: "location", id: row.locationId } : { type: "asset", id: row.assetId! };
    if (!await lockTarget(tx, s, target)) return false;

    // Recheck after waiting for the target. An earlier decision may have won.
    const [pending] = await tx.select({ id: g.id }).from(g).where(current).for("update");
    if (!pending) return false;
    const archive = { state: "archived" as const, archivedBy: s.userId, archivedAt: new Date() };
    if (decision === "approved" && row.replaces) {
      const [prior] = await tx.update(g).set(archive)
        .where(and(belongsTo(s, target), eq(g.id, row.replaces), eq(g.state, "approved"))).returning({ id: g.id });
      if (!prior) return false;
    }
    await tx.update(g).set(decision === "archived" ? archive :
      { state: decision, reviewedAt: new Date(), reviewedBy: s.userId }).where(current);
    return true;
  });
}
