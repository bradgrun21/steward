import { and, eq, inArray, isNull } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { inventoryScope, itemInput } from "./inventory";
const { locations: l, inventoryEntries: t } = schema;
type Scope = NonNullable<ReturnType<typeof inventoryScope>>;

export async function verifiedInventory(db: DB, scope: Scope | null) {
  if (!scope) return null;
  const roots = await db.select({ id: l.id }).from(l).where(and(eq(l.orgId, scope.orgId),
    isNull(l.parentId), inArray(l.id, scope.buildings.map(b => b.id))));
  return roots.length === scope.buildings.length ? scope : null;
}

function visible(s: Scope) {
  return and(eq(t.orgId, s.orgId), inArray(t.buildingId, s.buildings.map(b => b.id)));
}

export function listItems(db: DB, s: Scope) {
  return db.select({ id: t.id, name: t.name, category: t.category, spot: t.spot,
    notes: t.notes, buildingId: t.buildingId, state: t.state, replaces: t.replaces })
    .from(t).where(and(visible(s), inArray(t.state, ["approved", "pending"]))).orderBy(t.name);
}

export async function propose(db: DB, s: Scope, input: unknown) {
  const parsed = itemInput.safeParse(input);
  if (!parsed.success || !s.buildings.some(b => b.id === parsed.data.buildingId)) return false;
  const item = parsed.data;
  if (item.replaces) {
    const [old] = await db.select({ id: t.id }).from(t).where(and(visible(s),
      eq(t.id, item.replaces), eq(t.state, "approved")));
    if (!old) return false;
  }
  await db.insert(t).values({ ...item, orgId: s.orgId, proposedBy: s.userId });
  return true;
}

export async function review(db: DB, s: Scope, id: string, decision: string) {
  if (!s.reviewer || !["approved", "rejected", "archived"].includes(decision)) return false;
  const state = decision as "approved" | "rejected" | "archived";
  const stale = new Error("Previous record changed");
  try {
    return await db.transaction(async tx => {
      const [row] = await tx.update(t).set({ state, reviewedBy: s.userId, reviewedAt: new Date() })
        .where(and(visible(s), eq(t.id, id), eq(t.state, state === "archived" ? "approved" : "pending")))
        .returning({ replaces: t.replaces });
      if (!row) return false;
      if (state === "approved" && row.replaces) {
        const [old] = await tx.update(t).set({ state: "archived" }).where(and(visible(s),
          eq(t.id, row.replaces), eq(t.state, "approved"))).returning({ id: t.id });
        if (!old) throw stale;
      }
      return true;
    });
  } catch (error) {
    if (error === stale) return false;
    throw error;
  }
}
