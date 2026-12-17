"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { isValidDate } from "@/lib/dates";
import { cents, oneOf, str, type ActionState } from "@/lib/form";
import { DOC_KINDS, PROJECT_STATUS, type DocKind, type ProjectStatus } from "@/lib/project-math";
import { removeStored, saveDocument } from "@/lib/uploads";

const { projects, projectLines, projectDocs, projectSteps, locations, vendors } = schema;
const UUID = /^[0-9a-f-]{36}$/;
const STATUSES = Object.keys(PROJECT_STATUS) as ProjectStatus[];
const KINDS = Object.keys(DOC_KINDS) as DocKind[];
const MAX_CENTS = 2_000_000_000;

async function mine(orgId: string, id: string) {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const [p] = await db.select().from(projects).where(and(eq(projects.id, id), eq(projects.orgId, orgId)));
  return p ?? null;
}

/** A money field: null when left empty, an error when it isn't a sensible amount. */
function money(fd: FormData, key: string, label: string): { value: number | null } | { error: string } {
  if (!str(fd, key)) return { value: null };
  const c = cents(fd, key);
  if (c === null || c < 0 || c > MAX_CENTS) return { error: `${label} isn't a valid amount.` };
  return { value: c };
}

async function details(orgId: string, fd: FormData) {
  const name = str(fd, "name", 120);
  if (!name) return { error: "Give the project a name, like “Nursery remodel”." };
  const startDate = str(fd, "startDate") || null;
  const targetDate = str(fd, "targetDate") || null;
  if ((startDate && !isValidDate(startDate)) || (targetDate && !isValidDate(targetDate))) return { error: "One of the dates isn't valid." };
  if (startDate && targetDate && targetDate < startDate) return { error: "The finish date is before the start date." };
  const locId = str(fd, "locationId");
  const db = await getDb();
  const [loc] = UUID.test(locId) ? await db.select({ id: locations.id }).from(locations).where(and(eq(locations.id, locId), eq(locations.orgId, orgId))) : [];
  return { values: { name, description: str(fd, "description", 2000), locationId: loc?.id ?? null, status: oneOf(fd, "status", STATUSES, "planning"), startDate, targetDate } };
}

export async function createProject(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("capital");
  const d = await details(org.id, fd);
  if ("error" in d) return { error: d.error };
  const db = await getDb();
  const [made] = await db.insert(projects).values({ ...d.values, orgId: org.id }).returning({ id: projects.id });
  revalidatePath("/projects");
  redirect(`/projects/${made.id}`);
}

export async function saveProject(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("capital");
  if (!(await mine(org.id, id))) return { error: "That project no longer exists." };
  const d = await details(org.id, fd);
  if ("error" in d) return { error: d.error };
  const db = await getDb();
  await db.update(projects).set(d.values).where(eq(projects.id, id));
  revalidatePath("/projects", "layout");
  return { ok: "Saved" };
}

export async function deleteProject(id: string) {
  const { org, user } = await requireTab("capital");
  if (user.role !== "admin") redirect(`/projects/${id}`);
  const p = await mine(org.id, id);
  if (p) {
    const db = await getDb();
    const files = await db.select({ storedName: projectDocs.storedName }).from(projectDocs).where(eq(projectDocs.projectId, p.id));
    await db.delete(projects).where(eq(projects.id, p.id));
    for (const f of files) if (f.storedName) await removeStored(org.id, f.storedName).catch(() => {});
  }
  revalidatePath("/projects");
  redirect("/projects");
}

async function vendorOf(orgId: string, fd: FormData): Promise<string | null> {
  const id = str(fd, "vendorId");
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const [v] = await db.select({ id: vendors.id }).from(vendors).where(and(eq(vendors.id, id), eq(vendors.orgId, orgId)));
  return v?.id ?? null;
}

/** Adds a line to the breakdown, or changes one. */
export async function saveLine(projectId: string, lineId: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("capital");
  const p = await mine(org.id, projectId);
  if (!p) return { error: "That project no longer exists." };
  const name = str(fd, "name", 120);
  if (!name) return { error: "Say what the line is for, like “Flooring”." };
  const initial = money(fd, "initial", "The initial price");
  if ("error" in initial) return { error: initial.error };
  const actual = money(fd, "actual", "The actual cost");
  if ("error" in actual) return { error: actual.error };
  const db = await getDb();
  // a new part goes under a top-level line of this project; parts can't have parts
  const under = str(fd, "parentId");
  let parentId: string | null = null;
  if (!lineId && under) {
    const [parent] = UUID.test(under) ? await db.select().from(projectLines).where(and(eq(projectLines.id, under), eq(projectLines.projectId, p.id))) : [];
    if (!parent || parent.parentId) return { error: "That line no longer exists." };
    parentId = parent.id;
  }
  const values = { name, vendorId: await vendorOf(org.id, fd), initialCents: initial.value, actualCents: actual.value, note: str(fd, "note", 500) };
  if (lineId) {
    if (!UUID.test(lineId)) return { error: "That line no longer exists." };
    const done = await db.update(projectLines).set(values).where(and(eq(projectLines.id, lineId), eq(projectLines.projectId, p.id))).returning({ id: projectLines.id });
    if (!done.length) return { error: "That line no longer exists." };
  } else {
    if ((await db.select({ id: projectLines.id }).from(projectLines).where(eq(projectLines.projectId, p.id))).length >= 200) return { error: "That's a lot of lines for one project." };
    await db.insert(projectLines).values({ ...values, parentId, orgId: org.id, projectId: p.id });
  }
  revalidatePath(`/projects/${p.id}`);
  revalidatePath("/projects");
  return { ok: lineId ? "Saved" : `${name} added` };
}

export async function removeLine(projectId: string, lineId: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("capital");
  const p = await mine(org.id, projectId);
  if (!p || !UUID.test(lineId)) return { error: "That line no longer exists." };
  const db = await getDb();
  // its files stay on the project, no longer tied to a line
  await db.delete(projectLines).where(and(eq(projectLines.id, lineId), eq(projectLines.projectId, p.id)));
  revalidatePath(`/projects/${p.id}`);
  revalidatePath("/projects");
  return { ok: "Removed. Its files are still on the project." };
}

/** Files quotes, invoices and anything else on a project, several at once. An amount alone can be recorded too. */
export async function addProjectFiles(projectId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireTab("capital");
  const p = await mine(org.id, projectId);
  if (!p) return { error: "That project no longer exists." };
  const kind = oneOf(fd, "kind", KINDS, "other");
  const amount = money(fd, "amount", "The amount");
  if ("error" in amount) return { error: amount.error };
  const docDate = str(fd, "docDate") || null;
  if (docDate && !isValidDate(docDate)) return { error: "The date isn't valid." };
  const db = await getDb();
  const chosen = str(fd, "lineId");
  const newName = str(fd, "newLine", 120);
  let line = UUID.test(chosen) ? (await db.select().from(projectLines).where(and(eq(projectLines.id, chosen), eq(projectLines.projectId, p.id))))[0] : undefined;

  const picked = fd.getAll("file").filter((f) => typeof f !== "string" && f.size > 0).slice(0, 10);
  if (!picked.length && amount.value === null) return { error: "Choose a file, or enter an amount to record without one." };
  if (chosen === "new" && !newName) return { error: "Name the new line, like “Flooring”." };
  const saved = [];
  try {
    for (const f of picked) {
      const s = await saveDocument(org.id, f);
      if (s) saved.push(s);
    }
  } catch (e) {
    for (const s of saved) await removeStored(org.id, s.storedName).catch(() => {});
    return { error: (e as Error).message };
  }

  const asInitial = kind === "quote" && amount.value !== null && fd.get("asInitial") === "on";
  if (chosen === "new") {
    [line] = await db.insert(projectLines).values({ orgId: org.id, projectId: p.id, name: newName, vendorId: await vendorOf(org.id, fd), initialCents: asInitial ? amount.value : null }).returning();
  } else if (line && asInitial) {
    await db.update(projectLines).set({ initialCents: amount.value }).where(eq(projectLines.id, line.id));
  }
  const base = { orgId: org.id, projectId: p.id, lineId: line?.id ?? null, kind, docDate, note: str(fd, "note", 300), uploadedById: user.id };
  // one amount covers the upload as a whole, so it is kept on the first file only
  if (saved.length) await db.insert(projectDocs).values(saved.map((s, i) => ({ ...base, filename: s.filename, storedName: s.storedName, amountCents: i === 0 ? amount.value : null })));
  else await db.insert(projectDocs).values({ ...base, amountCents: amount.value });
  revalidatePath(`/projects/${p.id}`);
  revalidatePath("/projects");
  const what = saved.length ? `${saved.length} file${saved.length === 1 ? "" : "s"} saved` : "Amount recorded";
  return { ok: `${what}${line ? ` on ${line.name}` : ""}${asInitial ? ", and used as the line's initial price" : ""}.` };
}

export async function removeProjectFile(projectId: string, docId: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("capital");
  const p = await mine(org.id, projectId);
  if (!p || !UUID.test(docId)) return { error: "That file no longer exists." };
  const db = await getDb();
  const gone = await db.delete(projectDocs).where(and(eq(projectDocs.id, docId), eq(projectDocs.projectId, p.id))).returning({ storedName: projectDocs.storedName });
  for (const g of gone) if (g.storedName) await removeStored(org.id, g.storedName).catch(() => {});
  revalidatePath(`/projects/${p.id}`);
  revalidatePath("/projects");
  return { ok: "Removed" };
}

export async function saveStep(projectId: string, stepId: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("capital");
  const p = await mine(org.id, projectId);
  if (!p) return { error: "That project no longer exists." };
  const title = str(fd, "title", 120);
  if (!title) return { error: "Say what the step is, like “Demolition”." };
  const startDate = str(fd, "startDate");
  const endDate = str(fd, "endDate") || startDate;
  if (!isValidDate(startDate) || !isValidDate(endDate)) return { error: "Give the step a start date." };
  if (endDate < startDate) return { error: "The step ends before it starts." };
  const values = { title, startDate, endDate, done: fd.get("done") === "on" };
  const db = await getDb();
  if (stepId) {
    if (!UUID.test(stepId)) return { error: "That step no longer exists." };
    await db.update(projectSteps).set(values).where(and(eq(projectSteps.id, stepId), eq(projectSteps.projectId, p.id)));
  } else {
    if ((await db.select({ id: projectSteps.id }).from(projectSteps).where(eq(projectSteps.projectId, p.id))).length >= 200) return { error: "That's a lot of steps for one project." };
    await db.insert(projectSteps).values({ ...values, orgId: org.id, projectId: p.id });
  }
  revalidatePath(`/projects/${p.id}`);
  return { ok: stepId ? "Saved" : `${title} added` };
}

export async function toggleStep(projectId: string, stepId: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("capital");
  const p = await mine(org.id, projectId);
  if (!p || !UUID.test(stepId)) return { error: "That step no longer exists." };
  const db = await getDb();
  const [s] = await db.select().from(projectSteps).where(and(eq(projectSteps.id, stepId), eq(projectSteps.projectId, p.id)));
  if (s) await db.update(projectSteps).set({ done: !s.done }).where(eq(projectSteps.id, s.id));
  revalidatePath(`/projects/${p.id}`);
  return {};
}

export async function removeStep(projectId: string, stepId: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("capital");
  const p = await mine(org.id, projectId);
  if (!p || !UUID.test(stepId)) return { error: "That step no longer exists." };
  const db = await getDb();
  await db.delete(projectSteps).where(and(eq(projectSteps.id, stepId), eq(projectSteps.projectId, p.id)));
  revalidatePath(`/projects/${p.id}`);
  return { ok: "Removed" };
}
