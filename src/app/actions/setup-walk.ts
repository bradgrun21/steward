"use server";

import { and, eq, isNull, max, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { createSession, requireSiteAdmin } from "@/lib/auth";
import {
  CURRENT_VERSION,
  RESULTS,
  captureFields,
  checklist,
  cleanFeatures,
  fieldKind,
  findItem,
  lastKey,
  type Answer,
  type Result,
} from "@/lib/checklist";
import { PRIORITIES } from "@/lib/constants";
import { formatDate, todayIn } from "@/lib/dates";
import { str, type ActionState } from "@/lib/form";
import { newAssetCode } from "@/lib/asset-code";
import { filePlan, NOTHING_FILED } from "@/lib/setup-file";
import { savePhotos } from "@/lib/uploads";

const { organizations, locations, walkthroughs, walkAnswers, assets, pmTasks, walkthroughItems } = schema;

// The setup walk belongs to the site administrator alone. Everything it writes
// goes to the client that is open at the time.

const UUID = /^[0-9a-f-]{36}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "client"
  );
}

/** Switches to a client and lands on the setup walk screen for it. */
export async function walkClient(orgId: string) {
  const { user, home, org } = await requireSiteAdmin();
  const db = await getDb();
  const [target] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!target) redirect("/setup");
  const homeId = home?.id ?? org.id;
  await createSession(user, target.id === homeId ? null : target.id);
  redirect("/setup");
}

/** Adds a client that isn't in the system yet and switches to it, ready to walk. */
export async function walkNewClient(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { user, home, org } = await requireSiteAdmin();
  const name = str(fd, "orgName", 120);
  if (!name) return { error: "Enter the new client's name." };
  const db = await getDb();
  const same = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.name, name)).limit(1);
  if (same.length) return { error: `${name} is already a client. Pick it from the list above.` };
  let slug = slugify(name);
  for (let i = 2; ; i++) {
    const taken = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, slug)).limit(1);
    if (!taken.length) break;
    slug = `${slugify(name)}-${i}`;
  }
  const timezone = (home ?? org).timezone;
  const [made] = await db.insert(organizations).values({ name, slug, timezone }).returning({ id: organizations.id });
  await createSession(user, made.id);
  revalidatePath("/clients");
  redirect("/setup");
}

export async function startSetupWalk(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireSiteAdmin();
  const db = await getDb();
  const list = checklist(CURRENT_VERSION);
  const picked = str(fd, "siteId");
  const newName = str(fd, "newSite", 120);
  const features = cleanFeatures(list, fd.getAll("feature").map(String));
  const skipped = list.sections.map((s) => s.id).filter((id) => fd.getAll("skip").includes(id));
  if (skipped.length === list.sections.length) return { error: "Leave at least one section to walk." };

  let site: { id: string; name: string } | undefined;
  if (picked === "new" || !picked) {
    if (!newName) return { error: "Pick a building, or type the new building's name." };
    const same = await db
      .select({ id: locations.id })
      .from(locations)
      .where(and(eq(locations.orgId, org.id), isNull(locations.parentId), eq(locations.name, newName)))
      .limit(1);
    if (same.length) return { error: `${newName} is already a building here. Pick it from the list.` };
    [site] = await db.insert(locations).values({ orgId: org.id, name: newName, features }).returning({ id: locations.id, name: locations.name });
  } else {
    if (!UUID.test(picked)) return { error: "Pick a building." };
    [site] = await db
      .update(locations)
      .set({ features })
      .where(and(eq(locations.id, picked), eq(locations.orgId, org.id), isNull(locations.parentId)))
      .returning({ id: locations.id, name: locations.name });
    if (!site) return { error: "Pick a building." };
  }
  const [w] = await db
    .insert(walkthroughs)
    .values({
      orgId: org.id,
      name: `${site.name} setup walk, ${formatDate(todayIn(org.timezone))}`,
      siteId: site.id,
      kind: "setup",
      checklistVersion: list.version,
      skippedSections: skipped,
      createdById: user.id,
    })
    .returning({ id: walkthroughs.id });
  revalidatePath("/setup");
  revalidatePath("/locations");
  redirect(`/setup/${w.id}`);
}

async function ownedWalk(orgId: string, id: string) {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const [w] = await db
    .select()
    .from(walkthroughs)
    .where(and(eq(walkthroughs.id, id), eq(walkthroughs.orgId, orgId), eq(walkthroughs.kind, "setup")));
  return w ?? null;
}

const toAnswer = (r: typeof walkAnswers.$inferSelect): Answer => ({
  id: r.id,
  sectionId: r.sectionId,
  itemId: r.itemId,
  seq: r.seq,
  name: r.name,
  result: r.result,
  failedChecks: r.failedChecks,
  capture: r.capture,
  lastDone: r.lastDone,
  later: r.later,
  note: r.note,
  priority: r.priority,
  photos: r.photos,
});

export type AnswerInput = {
  name?: string | null;
  result?: string | null;
  failedChecks?: string[];
  capture?: Record<string, string>;
  lastDone?: Record<string, string>;
  later?: string[];
  note?: string | null;
  priority?: string | null;
};

export type SaveResult = { answer?: Answer; error?: string };

const GONE = "This walk can't be found. Go back to the setup walk list.";

/**
 * Saves the whole state of one question (or one unit). Photos are kept
 * separately, so saving an answer never drops one.
 */
export async function saveAnswer(walkId: string, itemId: string, seq: number, input: AnswerInput): Promise<SaveResult> {
  const { org, user } = await requireSiteAdmin();
  const walk = await ownedWalk(org.id, walkId);
  if (!walk) return { error: GONE };
  const found = findItem(checklist(walk.checklistVersion), itemId);
  if (!found || !Number.isInteger(seq) || seq < 0 || seq > 500) return { error: "That question isn't on this checklist." };
  const { item, section } = found;
  if (!item.repeatable && seq !== 0) return { error: "That question isn't on this checklist." };

  const fields = captureFields(item);
  const rules = (item.compliance ?? []).map((c) => c.name);
  const capture: Record<string, string> = {};
  for (const key of fields) {
    const v = String(input.capture?.[key] ?? "").trim().slice(0, 300);
    if (!v) continue;
    if (fieldKind(key) === "date" && !DATE.test(v)) continue;
    capture[key] = v;
  }
  const lastDone: Record<string, string> = {};
  for (const rule of rules) {
    const v = String(input.lastDone?.[rule] ?? "");
    if (v === "never" || DATE.test(v)) lastDone[rule] = v;
  }
  // a detail that has an answer is no longer a loose end
  const later = [...new Set(input.later ?? [])].filter(
    (k) => (fields.includes(k) && !capture[k]) || rules.some((r) => lastKey(r) === k && !lastDone[r]),
  );
  const result = RESULTS.includes(input.result as Result) ? (input.result as Result) : null;
  const values = {
    name: String(input.name ?? "").trim().slice(0, 120) || null,
    result,
    failedChecks: result === "fail" ? (item.checks ?? []).filter((c) => input.failedChecks?.includes(c)) : [],
    capture,
    lastDone,
    later,
    note: String(input.note ?? "").trim().slice(0, 2000) || null,
    priority: result === "fail" && PRIORITIES.includes(input.priority as (typeof PRIORITIES)[number]) ? (input.priority as (typeof PRIORITIES)[number]) : null,
    updatedAt: new Date(),
  };
  const db = await getDb();
  const [row] = await db
    .insert(walkAnswers)
    .values({ orgId: org.id, walkthroughId: walk.id, sectionId: section.id, itemId, seq, createdById: user.id, ...values })
    .onConflictDoUpdate({ target: [walkAnswers.walkthroughId, walkAnswers.itemId, walkAnswers.seq], set: values })
    .returning();
  return { answer: toAnswer(row) };
}

/** Adds the next unit of a repeated item (another AC unit, another extinguisher). */
export async function addUnit(walkId: string, itemId: string): Promise<SaveResult> {
  const { org, user } = await requireSiteAdmin();
  const walk = await ownedWalk(org.id, walkId);
  if (!walk) return { error: GONE };
  const found = findItem(checklist(walk.checklistVersion), itemId);
  if (!found?.item.repeatable) return { error: "That question isn't on this checklist." };
  const db = await getDb();
  const [{ top }] = await db
    .select({ top: max(walkAnswers.seq) })
    .from(walkAnswers)
    .where(and(eq(walkAnswers.walkthroughId, walk.id), eq(walkAnswers.itemId, itemId)));
  const seq = (top ?? 0) + 1;
  // "none here" no longer holds once a unit is added
  await db.delete(walkAnswers).where(and(eq(walkAnswers.walkthroughId, walk.id), eq(walkAnswers.itemId, itemId), eq(walkAnswers.seq, 0)));
  const [row] = await db
    .insert(walkAnswers)
    .values({ orgId: org.id, walkthroughId: walk.id, sectionId: found.section.id, itemId, seq, createdById: user.id })
    .returning();
  return { answer: toAnswer(row) };
}

export async function removeUnit(walkId: string, answerId: string): Promise<{ ok?: true; error?: string }> {
  const { org } = await requireSiteAdmin();
  const walk = await ownedWalk(org.id, walkId);
  if (!walk || !UUID.test(answerId)) return { error: GONE };
  const db = await getDb();
  await db.delete(walkAnswers).where(and(eq(walkAnswers.id, answerId), eq(walkAnswers.walkthroughId, walk.id), eq(walkAnswers.orgId, org.id)));
  return { ok: true };
}

/** Adds photos to a question or unit. The answer is created if this is the first thing saved on it. */
export async function addAnswerPhotos(walkId: string, itemId: string, seq: number, fd: FormData): Promise<SaveResult> {
  const { org, user } = await requireSiteAdmin();
  const walk = await ownedWalk(org.id, walkId);
  if (!walk) return { error: GONE };
  const found = findItem(checklist(walk.checklistVersion), itemId);
  if (!found || !Number.isInteger(seq) || seq < 0 || (!found.item.repeatable && seq !== 0)) return { error: "That question isn't on this checklist." };
  let saved: string[];
  try {
    saved = await savePhotos(org.id, fd.getAll("photos"), 6);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "That photo could not be saved." };
  }
  if (!saved.length) return { error: "Choose a photo first." };
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(walkAnswers)
    .where(and(eq(walkAnswers.walkthroughId, walk.id), eq(walkAnswers.itemId, itemId), eq(walkAnswers.seq, seq)));
  const photos = [...(existing?.photos ?? []), ...saved].slice(0, 12);
  const [row] = await db
    .insert(walkAnswers)
    .values({ orgId: org.id, walkthroughId: walk.id, sectionId: found.section.id, itemId, seq, createdById: user.id, photos })
    .onConflictDoUpdate({ target: [walkAnswers.walkthroughId, walkAnswers.itemId, walkAnswers.seq], set: { photos, updatedAt: new Date() } })
    .returning();
  return { answer: toAnswer(row) };
}

export async function removeAnswerPhoto(walkId: string, answerId: string, photo: string): Promise<SaveResult> {
  const { org } = await requireSiteAdmin();
  const walk = await ownedWalk(org.id, walkId);
  if (!walk || !UUID.test(answerId)) return { error: GONE };
  const db = await getDb();
  const [existing] = await db.select().from(walkAnswers).where(and(eq(walkAnswers.id, answerId), eq(walkAnswers.walkthroughId, walk.id)));
  if (!existing) return { error: GONE };
  const [row] = await db
    .update(walkAnswers)
    .set({ photos: existing.photos.filter((p) => p !== photo), updatedAt: new Date() })
    .where(eq(walkAnswers.id, existing.id))
    .returning();
  return { answer: toAnswer(row) };
}

/** Leaves a whole section out of this walk, or puts it back. Answers already given are kept. */
export async function setSectionSkipped(walkId: string, sectionId: string, skip: boolean) {
  const { org } = await requireSiteAdmin();
  const walk = await ownedWalk(org.id, walkId);
  if (!walk) redirect("/setup");
  const ids = checklist(walk.checklistVersion).sections.map((s) => s.id);
  if (!ids.includes(sectionId)) redirect(`/setup/${walk.id}`);
  const set = new Set(walk.skippedSections);
  if (skip) set.add(sectionId);
  else set.delete(sectionId);
  const skippedSections = ids.filter((id) => set.has(id));
  if (skippedSections.length === ids.length) redirect(`/setup/${walk.id}`);
  const db = await getDb();
  await db.update(walkthroughs).set({ skippedSections }).where(eq(walkthroughs.id, walk.id));
  revalidatePath(`/setup/${walk.id}`);
  redirect(skip ? `/setup/${walk.id}` : `/setup/${walk.id}?s=${sectionId}`);
}

/** Changes what the building has, part-way through a walk ("there is an elevator after all"). */
export async function setWalkFeatures(walkId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireSiteAdmin();
  const walk = await ownedWalk(org.id, walkId);
  if (!walk?.siteId) return { error: GONE };
  const features = cleanFeatures(checklist(walk.checklistVersion), fd.getAll("feature").map(String));
  const db = await getDb();
  await db.update(locations).set({ features }).where(and(eq(locations.id, walk.siteId), eq(locations.orgId, org.id)));
  revalidatePath(`/setup/${walk.id}`);
  return { ok: "Saved. The checklist now matches." };
}

/** Answers one loose end from the desk. */
export async function resolveLooseEnd(walkId: string, answerId: string, key: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireSiteAdmin();
  const walk = await ownedWalk(org.id, walkId);
  if (!walk || !UUID.test(answerId)) return { error: GONE };
  const db = await getDb();
  const [a] = await db.select().from(walkAnswers).where(and(eq(walkAnswers.id, answerId), eq(walkAnswers.walkthroughId, walk.id)));
  if (!a) return { error: "That item is no longer on the walk." };
  const item = findItem(checklist(walk.checklistVersion), a.itemId)?.item;
  if (!item) return { error: "That question isn't on this checklist." };
  const value = str(fd, "value", 300);
  const unknown = fd.get("unknown") === "1";
  const set: Partial<typeof walkAnswers.$inferInsert> = { updatedAt: new Date() };
  if (key === "result") {
    if (!RESULTS.includes(value as Result) || value === "later") return { error: "Choose Pass, Fail or N/A." };
    set.result = value as Result;
  } else if (key.startsWith("last:")) {
    const rule = key.slice(5);
    if (!item.compliance?.some((c) => c.name === rule)) return { error: "That inspection isn't on this checklist." };
    if (!unknown && !DATE.test(value)) return { error: "Enter the date, or choose Never done." };
    set.lastDone = { ...a.lastDone, [rule]: unknown ? "never" : value };
    set.later = a.later.filter((k) => k !== key);
  } else {
    if (!captureFields(item).includes(key)) return { error: "That detail isn't on this checklist." };
    if (unknown) {
      // nobody knows: stop asking, leave it blank
      set.later = a.later.filter((k) => k !== key);
    } else {
      if (!value) return { error: "Type the answer first." };
      if (fieldKind(key) === "date" && !DATE.test(value)) return { error: "Enter a date." };
      set.capture = { ...a.capture, [key]: value };
      set.later = a.later.filter((k) => k !== key);
    }
  }
  await db.update(walkAnswers).set(set).where(eq(walkAnswers.id, a.id));
  revalidatePath(`/setup/${walk.id}/loose-ends`);
  revalidatePath(`/setup/${walk.id}`);
  return undefined;
}


/**
 * Files what was ticked on the review screen: units become assets, inspections
 * become recurring tasks, fails become findings. Safe to run again: anything
 * already filed is left alone.
 */
export async function fileWalk(walkId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireSiteAdmin();
  if (!UUID.test(walkId)) return { error: "That walk no longer exists." };
  const db = await getDb();
  const [walk] = await db
    .select()
    .from(walkthroughs)
    .where(and(eq(walkthroughs.id, walkId), eq(walkthroughs.orgId, org.id), eq(walkthroughs.kind, "setup")));
  if (!walk) return { error: "That walk no longer exists." };
  const [site] = walk.siteId ? await db.select().from(locations).where(and(eq(locations.id, walk.siteId), eq(locations.orgId, org.id))) : [];
  const answers = (await db.select().from(walkAnswers).where(eq(walkAnswers.walkthroughId, walk.id))) as Answer[];
  const filed = { ...NOTHING_FILED, ...walk.filed };
  filed.assets = { ...filed.assets };
  filed.tasks = { ...filed.tasks };
  filed.findings = { ...filed.findings };
  const plan = filePlan(checklist(walk.checklistVersion), site?.features ?? [], walk.skippedSections, answers, filed, todayIn(org.timezone));
  const picked = (name: string) => new Set(fd.getAll(name).filter((v): v is string => typeof v === "string"));
  const wantAssets = picked("asset");
  const wantTasks = picked("task");
  const wantFindings = picked("finding");
  const locationId = site?.id ?? null;
  let made = 0;
  let matched = 0;

  for (const a of plan.assets.filter((a) => !a.filed && wantAssets.has(a.key))) {
    // the same serial number already on file means the same piece of equipment
    const [same] = a.serialNumber
      ? await db
          .select({ id: assets.id })
          .from(assets)
          .where(and(eq(assets.orgId, org.id), sql`lower(${assets.serialNumber}) = ${a.serialNumber.toLowerCase()}`))
          .limit(1)
      : [];
    if (same) {
      filed.assets[a.key] = same.id;
      matched++;
      continue;
    }
    const [row] = await db
      .insert(assets)
      .values({
        orgId: org.id,
        code: await newAssetCode(),
        name: a.name.slice(0, 200),
        category: a.category,
        locationId,
        manufacturer: a.manufacturer,
        model: a.model,
        serialNumber: a.serialNumber,
        installDate: a.installDate,
        warrantyExpires: a.warrantyExpires,
        notes: a.notes,
        photo: a.photo,
      })
      .returning({ id: assets.id });
    filed.assets[a.key] = row.id;
    made++;
  }
  let tasks = 0;
  for (const t of plan.tasks.filter((t) => !t.filed && wantTasks.has(t.key))) {
    const [row] = await db
      .insert(pmTasks)
      .values({
        orgId: org.id,
        title: t.title.slice(0, 200),
        instructions: t.instructions,
        assetId: t.assetKey ? (filed.assets[t.assetKey] ?? null) : null,
        locationId,
        category: t.category,
        compliance: t.compliance,
        authority: t.authority?.slice(0, 200) ?? null,
        intervalValue: t.intervalValue,
        intervalUnit: t.intervalUnit,
        nextDueDate: t.nextDueDate,
      })
      .returning({ id: pmTasks.id });
    filed.tasks[t.key] = row.id;
    tasks++;
  }
  let findings = 0;
  for (const f of plan.findings.filter((f) => !f.filed && wantFindings.has(f.key))) {
    const [row] = await db
      .insert(walkthroughItems)
      .values({
        orgId: org.id,
        walkthroughId: walk.id,
        locationId,
        note: f.priority && f.priority !== "normal" ? `${f.note} (${f.priority} priority)` : f.note,
        photos: f.photos,
        createdById: user.id,
      })
      .returning({ id: walkthroughItems.id });
    filed.findings[f.key] = row.id;
    findings++;
  }
  if (!made && !matched && !tasks && !findings) return { error: "Tick at least one thing to file." };
  await db.update(walkthroughs).set({ filed }).where(eq(walkthroughs.id, walk.id));
  revalidatePath("/", "layout");
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return {
    ok: `Filed ${n(made, "asset", "assets")}, ${n(tasks, "task", "tasks")} and ${n(findings, "finding", "findings")}.${
      matched ? ` ${n(matched, "unit was", "units were")} already in Assets, matched by serial number.` : ""
    }`,
  };
}
