import { and, asc, eq, inArray, isNull, like, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import { toE164 } from "./sms";

const { ownerRecords: r, ownerBinding: b, users: u, locations: l, organizations: o } = schema;
const key = (org: string, site: string | null) => "facilities:" + org + ":" + (site ?? "all");
const list = z.strictObject({ users: z.array(z.uuid()) });
const activeOwner = and(
  eq(b.ownerId, u.id),
  eq(b.orgId, u.orgId),
  eq(u.active, true),
  eq(u.siteAdmin, true),
  eq(u.role, "admin"),
);
type Selection = { users: string[]; revision: number };
type Scope = { orgId: string; ownerId: string };

async function contacts(db: DB, orgs: string[]) {
  const rows = await db
    .select({
      id: u.id, orgId: u.orgId, name: u.name, phone: u.phone, role: u.role, hidden: u.hiddenTabs,
    })
    .from(u)
    .where(and(inArray(u.orgId, orgs), eq(u.active, true), lte(u.smsConsentAt, new Date())))
    .orderBy(asc(u.name), asc(u.id));
  return rows.flatMap((person) => {
    const phone = toE164(person.phone);
    // Client logins can see their organization's jobs. Only a deliberate selection
    // may include them, never a staff assignment left behind by a role change.
    const allowed = person.role === "admin" || person.role === "client" ||
      (person.role === "staff" && !person.hidden.includes("work-orders"));
    return phone && allowed ? [{ ...person, phone }] : [];
  });
}

// Shared by private Operations and inbound verification. Never send this directory
// to a browser. Only eligible routes or the selected organization's editor may leave it.
export async function facilitiesDirectory(db: DB, orgs: string[]) {
  const [places, people, saved] = await Promise.all([
    db.select({ id: l.id, org: l.orgId, parent: l.parentId, name: l.name })
      .from(l).where(inArray(l.orgId, orgs)),
    contacts(db, orgs),
    db.select({ key: r.key, content: r.content, revision: r.revision })
      .from(r)
      .innerJoin(b, and(eq(r.orgId, b.orgId), eq(r.ownerId, b.ownerId)))
      .innerJoin(u, activeOwner)
      .where(and(like(r.key, "facilities:%"), inArray(sql<string>`split_part(${r.key}, ':', 2)`, orgs))),
  ]);
  const byPlace = new Map(places.map((p) => [p.id, p]));
  const byId = new Map(people.map((p) => [p.id, p]));
  const lists = new Map<string, Selection>();
  for (const row of saved) {
    const parsed = list.safeParse(row.content);
    lists.set(row.key, { revision: row.revision, users: parsed.success ? parsed.data.users : [] });
  }
  function selection(org: string, site: string | null): Selection {
    const record = lists.get(key(org, site));
    return {
      revision: record?.revision ?? 0,
      users: (record?.users ?? []).filter((id) => byId.get(id)?.orgId === org),
    };
  }
  function location(org: string, id: string | null) {
    const path: string[] = [];
    const visited = new Set<string>();
    while (id && !visited.has(id)) {
      visited.add(id);
      const row = byPlace.get(id);
      if (!row || row.org !== org) break;
      path.unshift(row.name);
      if (!row.parent) return { path, site: id };
      id = row.parent;
    }
    return { path, site: null };
  }
  function routes(org: string, site: string | null, assigned: string | null) {
    const labels = new Map<string, string>();
    const assignee = assigned ? byId.get(assigned) : null;
    if (assignee?.orgId === org && assignee.role !== "client") labels.set(assignee.id, "Assigned");
    if (site) {
      for (const id of selection(org, site).users) {
        if (!labels.has(id)) labels.set(id, byPlace.get(site)?.name ?? "This location");
      }
    }
    for (const id of selection(org, null).users) {
      if (!labels.has(id)) labels.set(id, "All locations");
    }
    return Array.from(labels).flatMap(([id, label]) => {
      const person = byId.get(id);
      return person?.orgId === org ? [{ id, name: person.name, phone: person.phone, label }] : [];
    });
  }
  return { location, routes, selection, people };
}

// Called only after the owner action has verified access to the specific job.
export async function readFacilitiesTeam(db: DB, orgId: string, siteId: string | null) {
  const directory = await facilitiesDirectory(db, [orgId]);
  return {
    all: directory.selection(orgId, null),
    site: siteId && directory.location(orgId, siteId).site === siteId
      ? directory.selection(orgId, siteId)
      : { users: [] as string[], revision: 0 },
    people: directory.people.map(({ id, name, phone }) => ({ id, name, phone })),
  };
}

export async function writeFacilitiesTeam(
  db: DB, scope: Scope, orgId: string, siteId: string | null, revision: number, users: string[],
): Promise<boolean> {
  if (
    !z.uuid().safeParse(orgId).success || (siteId !== null && !z.uuid().safeParse(siteId).success) ||
    !Number.isSafeInteger(revision) || revision < 0 || !list.safeParse({ users }).success ||
    users.length !== new Set(users).size
  ) return false;
  return db.transaction(async (tx) => {
    const [owner] = await tx.select({ orgId: b.orgId, ownerId: b.ownerId })
      .from(b).innerJoin(u, activeOwner).limit(1).for("share");
    if (!owner || owner.orgId !== scope.orgId || owner.ownerId !== scope.ownerId) return false;
    const [target] = siteId
      ? await tx.select({ id: l.id }).from(l)
          .where(and(eq(l.id, siteId), eq(l.orgId, orgId), isNull(l.parentId))).for("share")
      : await tx.select({ id: o.id }).from(o).where(eq(o.id, orgId)).for("share");
    if (!target) return false;
    const allowed = new Set((await contacts(tx, [orgId])).map((p) => p.id));
    if (users.some((id) => !allowed.has(id))) return false;
    const recordKey = key(orgId, siteId);
    // Keep an empty record on removal so a stale editor cannot recreate a list.
    const saved = revision === 0
      ? await tx.insert(r).values({ ...owner, key: recordKey, content: { users } })
          .onConflictDoNothing().returning({ key: r.key })
      : await tx.update(r).set({ content: { users }, revision: revision + 1, updatedAt: new Date() })
          .where(and(eq(r.ownerId, owner.ownerId), eq(r.orgId, owner.orgId), eq(r.key, recordKey), eq(r.revision, revision)))
          .returning({ key: r.key });
    return saved.length === 1;
  });
}
