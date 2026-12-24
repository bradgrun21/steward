import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { isStaff } from "./queries";
import { z } from "zod";
import { schema, type DB } from "@/db";
import type { Walkthrough } from "@/db/schema";
import { PRIORITIES, tradesFor } from "./constants";
import { removeStored, savePhotos } from "./uploads";
import { insertWorkOrders } from "./work-orders";

const { walkthroughItems: items, walkthroughs, users, siteMaps, locations, organizations, workOrders } = schema;

const id = z.uuid().toLowerCase();
const title = z.string().trim().max(200);
const field = z.string().trim().max(2000);
export const walkDate = z.iso.date().refine(d => !d.startsWith("0000")).nullable();
const fields = z.object({
  id, title, note: field, priority: z.enum(PRIORITIES),
  locationId: id.nullable(), assignedToId: id.nullable(),
  category: z.string().trim().min(1).max(60).nullable(), dueDate: walkDate,
});
const coordinate = z.number().min(0).max(1).nullish();
const order = fields.extend({
  title: title.min(1), assignedToId: id,
  pinMapId: id.nullish(), pinX: coordinate, pinY: coordinate,
}).refine(row => row.pinMapId ? row.pinX != null && row.pinY != null : row.pinX == null && row.pinY == null);

export type WalkOrderDraft = z.infer<typeof order>;
export type WalkDraft = Omit<WalkOrderDraft, "assignedToId"> & { assignedToId: string | null };
type Scope = {
  org: { id: string; customTrades: string[] };
  user: { id: string; role: "admin" | "staff" };
  hidden: readonly string[];
  home?: object | null;
};
type Receipt = { id: string; number: number; itemId: string };
type Failure = { error: string; ok?: never };
export type CaptureResult = { ok: true; id: string; error?: never } | Failure;
export type BatchResult = { ok: true; orders: Receipt[]; error?: never } | Failure;
const missing = "This walkthrough is unavailable. Refresh and check your access.";
const conflict = "A finding has already changed. Refresh and check the linked orders.";
const invalid = "Check the title, priority, owner, date, trade and location.";

async function quickWalk(tx: DB, s: Scope, walkId: string) {
  if (s.hidden.includes("walkthroughs") || !id.safeParse(walkId).success) return;
  const [walk] = await tx.select().from(walkthroughs).where(and(
    eq(walkthroughs.orgId, s.org.id), eq(walkthroughs.id, walkId), eq(walkthroughs.kind, "quick")));
  return walk;
}

/** Every selected location, team member and map comes from the signed-in organization. */
export async function validateWalkRefs(tx: DB, s: Scope, walk: Walkthrough, rows: WalkDraft[]) {
  const orgId = s.org.id;
  const trades = tradesFor(s.org);
  if (rows.some(r => r.category && !trades.includes(r.category))) return "Choose a trade from the list.";
  const ids = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))];
  const owners = ids(rows.map(r => r.assignedToId));
  const rooms = ids([walk.siteId, ...rows.map(r => r.locationId)]);
  const maps = ids(rows.map(r => r.pinMapId));
  if (maps.length && s.hidden.includes("map")) return "You don’t have access to the map.";
  const team = owners.length ? await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.orgId, orgId), eq(users.active, true), isStaff, inArray(users.id, owners))).for("share") : [];
  if (team.length !== owners.length) return "Choose an active teammate for each assignment.";
  const places = rooms.length ? await tx.select({ id: locations.id, parentId: locations.parentId }).from(locations)
    .where(and(eq(locations.orgId, orgId), inArray(locations.id, rooms))).for("share") : [];
  const building = new Map(places.map(p => [p.id, p.parentId ?? p.id]));
  if (places.length !== rooms.length || (walk.siteId && places.some(p => building.get(p.id) !== walk.siteId)))
    return "Choose a location in this walkthrough’s building.";
  if (maps.length) {
    const plans = await tx.select({ id: siteMaps.id, building: siteMaps.locationId }).from(siteMaps)
      .where(and(eq(siteMaps.orgId, orgId), inArray(siteMaps.id, maps))).for("share");
    if (plans.length !== maps.length || rows.some(r => {
      if (!r.pinMapId) return false;
      const plan = plans.find(p => p.id === r.pinMapId);
      return !!plan?.building && plan.building !== building.get(r.locationId ?? walk.siteId ?? "");
    })) return "Choose a map for the selected building.";
  }
}

export async function captureFinding(db: DB, s: Scope, walkId: string, fd: FormData): Promise<CaptureResult> {
  if (!(fd instanceof FormData)) return { error: invalid };
  const parsed = fields.safeParse({
    id: fd.get("id"), title: fd.get("title") ?? "", note: fd.get("note") ?? "",
    priority: fd.get("priority") || "normal", locationId: fd.get("locationId") || null,
    assignedToId: fd.get("assignedToId") || null, category: fd.get("category") || null,
    dueDate: fd.get("dueDate") || null,
  });
  if (!parsed.success) return { error: invalid };
  const row = parsed.data;
  const files = fd.getAll("photos").filter(f => f instanceof File && f.size);
  if (!files.length && !row.note) return { error: "Add a photo or a note." };
  if (files.length > 12) return { error: "Use up to 12 photos per finding." };
  const orgId = s.org.id;
  const badPhoto = new Error("Photo upload failed");
  try {
    return await db.transaction(async (tx): Promise<CaptureResult> => {
      const walk = await quickWalk(tx, s, walkId);
      if (!walk) return { error: missing };
      const error = await validateWalkRefs(tx, s, walk, [row]);
      if (error) return { error };
      // Claim the phone's UUID before writing files. A lost response can be retried
      // without attaching a second set of photos or reopening a finished walk.
      const [claim] = await tx.insert(items).values({
        ...row, note: row.note || null, orgId, walkthroughId: walk.id, createdById: s.user.id,
        // A closed tab or interrupted AI request leaves a reviewable original.
        draftFlags: fd.get("draftRequested") === "1" ? ["Draft incomplete. Check this finding manually."] : [],
      }).onConflictDoNothing().returning({ id: items.id });
      if (!claim) {
        const [prior] = await tx.select().from(items).where(and(eq(items.id, row.id),
          eq(items.orgId, orgId), eq(items.walkthroughId, walk.id), eq(items.createdById, s.user.id)));
        if (!prior || (row.note && row.note !== prior.note && !prior.note?.endsWith("\n\nField note: " + row.note)) ||
          prior.photos.length !== files.length ||
          (row.title && row.title !== prior.title) || (row.locationId && row.locationId !== prior.locationId))
          return { error: conflict };
        return { ok: true, id: row.id };
      }
      if (files.length) {
        const photos: string[] = [];
        try {
          for (const file of files) photos.push(...await savePhotos(orgId, [file]));
        } catch {
          await Promise.all(photos.map(name => removeStored(orgId, name)));
          throw badPhoto;
        }
        await tx.update(items).set({ photos }).where(and(eq(items.id, row.id), eq(items.orgId, orgId)));
      }
      if (walk.status === "finished") await tx.update(walkthroughs).set({ status: "open", finishedAt: null })
        .where(and(eq(walkthroughs.id, walk.id), eq(walkthroughs.orgId, orgId)));
      return { ok: true, id: row.id };
    });
  } catch (e) {
    if (e === badPhoto) return { error: "Couldn’t save the photos. Use JPEG, PNG or WebP images under 10 MB each." };
    throw e;
  }
}

/** Late AI responses must never replace a decided, manually titled or another user's finding. */
export async function fillWalkDraft(db: DB, s: Scope, walkId: string, input: unknown): Promise<CaptureResult> {
  if (s.home || s.hidden.includes("work-orders")) return { error: missing };
  const parsed = fields.extend({
    title: title.min(1), draftFlags: z.array(z.string().trim().min(1).max(160)).max(4).default([]),
  }).safeParse(input);
  if (!parsed.success) return { error: invalid };
  const { id: itemId, note, ...draft } = parsed.data;
  return db.transaction(async (tx): Promise<CaptureResult> => {
    const walk = await quickWalk(tx, s, walkId);
    if (!walk) return { error: missing };
    const error = await validateWalkRefs(tx, s, walk, [parsed.data]);
    if (error) return { error };
    const target = and(eq(items.id, itemId), eq(items.orgId, s.org.id), eq(items.walkthroughId, walk.id),
      eq(items.createdById, s.user.id), eq(items.title, ""), isNull(items.action), isNull(items.workOrderId));
    const [prior] = await tx.select({ note: items.note, locationId: items.locationId }).from(items).where(target).for("update");
    if (!prior) return { error: conflict };
    const combined = prior.note && note && note !== prior.note ? note + "\n\nField note: " + prior.note : null;
    await tx.update(items).set({
      ...draft, locationId: prior.locationId ?? draft.locationId,
      note: combined && combined.length <= 2000 ? combined : prior.note || note || null,
    }).where(target);
    return { ok: true, id: itemId };
  });
}

export async function submitWalkOrders(db: DB, s: Scope, walkId: string, input: unknown): Promise<BatchResult> {
  if (s.home || s.hidden.includes("work-orders") || s.hidden.includes("walkthroughs")) return { error: missing };
  if (!Array.isArray(input) || !input.length || input.length > 50) return { error: "Choose 1 to 50 findings at a time." };
  const parsed = z.array(order).safeParse(input);
  if (!parsed.success) return { error: invalid };
  const rows = parsed.data;
  const ids = rows.map(row => row.id);
  if (new Set(ids).size !== ids.length) return { error: "Select each finding only once." };

  return db.transaction(async (tx): Promise<BatchResult> => {
    const walk = await quickWalk(tx, s, walkId);
    if (!walk) return { error: missing };
    if (!walk.siteId && rows.some(row => !row.locationId)) return { error: "Choose a location for every order." };
    const error = await validateWalkRefs(tx, s, walk, rows);
    if (error) return { error };

    // Take locks in the same order as single-order creation (counter, then
    // findings). Any competing submission sees either all links or none.
    const [org] = await tx.select({ id: organizations.id, requireApproval: organizations.requireApproval })
      .from(organizations).where(eq(organizations.id, s.org.id)).for("no key update");
    if (!org) return { error: missing };
    const findings = await tx.select().from(items)
      .where(and(eq(items.orgId, org.id), eq(items.walkthroughId, walk.id), inArray(items.id, ids)))
      .orderBy(asc(items.id)).for("update");
    if (findings.length !== rows.length) return { error: conflict };
    const prior = new Map(findings.map(i => [i.id, i]));
    const existing = findings.flatMap(i => i.workOrderId ? [i.workOrderId] : []);
    if (existing.length || findings.some(i => i.action)) {
      // Retry after an interrupted response. Never silently accept a different assignment.
      if (existing.length !== rows.length) return { error: conflict };
      const orders = await tx.select().from(workOrders).where(and(eq(workOrders.orgId, org.id), inArray(workOrders.id, existing)));
      const receipts: Receipt[] = [];
      for (const row of rows) {
        const item = prior.get(row.id)!;
        const wo = orders.find(o => o.id === item.workOrderId);
        if (!wo || item.action !== "in_house" || item.decidedById !== s.user.id ||
          wo.title !== row.title || wo.priority !== row.priority || wo.assignedToId !== row.assignedToId ||
          wo.locationId !== (row.locationId ?? walk.siteId) || wo.category !== row.category || wo.dueDate !== row.dueDate ||
          (item.note ?? "") !== row.note || wo.pinMapId !== (row.pinMapId ?? null) ||
          wo.pinX !== (row.pinX ?? null) || wo.pinY !== (row.pinY ?? null)) return { error: conflict };
        receipts.push({ id: wo.id, number: wo.number, itemId: row.id });
      }
      return { ok: true, orders: receipts };
    }

    const [creator] = await tx.select({ role: users.role }).from(users)
      .where(and(eq(users.id, s.user.id), eq(users.orgId, org.id), eq(users.active, true))).for("share");
    if (!creator) return { error: missing };
    const orders = await insertWorkOrders(tx, org, creator.role === "admin", rows.map(row => ({
      title: row.title, description: [row.note, `From walkthrough: ${walk.name}`].filter(Boolean).join("\n\n"),
      source: "staff", createdById: s.user.id, assignedToId: row.assignedToId,
      locationId: row.locationId ?? walk.siteId, priority: row.priority, category: row.category, dueDate: row.dueDate,
      photos: prior.get(row.id)!.photos.slice(0, 12),
      pinMapId: row.pinMapId ?? null, pinX: row.pinX ?? null, pinY: row.pinY ?? null,
    })));
    const decidedAt = new Date();
    for (const [index, row] of rows.entries()) {
      await tx.update(items).set({
        action: "in_house", workOrderId: orders[index].id, decidedById: s.user.id, decidedAt,
        title: row.title, note: row.note || null, assignedToId: row.assignedToId, locationId: row.locationId,
        priority: row.priority, category: row.category, dueDate: row.dueDate,
      }).where(and(eq(items.id, row.id), eq(items.orgId, org.id), eq(items.walkthroughId, walk.id)));
    }
    return { ok: true, orders: orders.map((wo, i) => ({ id: wo.id, number: wo.number, itemId: rows[i].id })) };
  });
}
