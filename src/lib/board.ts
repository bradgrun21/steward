import { and, eq, gte, inArray, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ACTIVE_STATUSES } from "./constants";
import { isStaff, locationOptions } from "./queries";

const { workOrders, users, vendors, assets } = schema;

import { columnOf, DONE_DAYS, type BoardCard, type BoardData } from "./board-columns";

export * from "./board-columns";

const day = (d: Date) => d.toISOString().slice(0, 10);

export async function boardData(orgId: string): Promise<BoardData> {
  const db = await getDb();
  const since = new Date(Date.now() - DONE_DAYS * 86_400_000);
  const rows = await db
    .select({ wo: workOrders, assignee: users.name, vendor: vendors.name, asset: assets.name })
    .from(workOrders)
    .leftJoin(users, eq(users.id, workOrders.assignedToId))
    .leftJoin(vendors, eq(vendors.id, workOrders.vendorId))
    .leftJoin(assets, eq(assets.id, workOrders.assetId))
    .where(
      and(
        eq(workOrders.orgId, orgId),
        or(inArray(workOrders.status, ACTIVE_STATUSES), and(eq(workOrders.status, "done"), gte(workOrders.completedAt, since))),
      ),
    )
    .limit(1000);
  const locs = await locationOptions(orgId);
  const byId = new Map(locs.map((l) => [l.id, l]));
  const cards: BoardCard[] = [];
  for (const { wo, assignee, vendor, asset } of rows) {
    const column = columnOf(wo);
    if (!column) continue;
    const loc = wo.locationId ? byId.get(wo.locationId) : undefined;
    cards.push({
      id: wo.id,
      number: wo.number,
      title: wo.title,
      column,
      priority: wo.priority,
      onHold: wo.status === "on_hold",
      category: wo.category,
      source: wo.source,
      buildingId: loc ? (loc.parentId ?? loc.id) : null,
      place: loc?.label ?? null,
      asset,
      vendorId: wo.vendorId,
      vendor,
      vendorStatus: wo.vendorStatus,
      assignedToId: wo.assignedToId,
      assignee,
      dueDate: wo.dueDate,
      scheduledFor: wo.scheduledFor,
      created: day(wo.createdAt),
      completed: wo.completedAt ? day(wo.completedAt) : null,
      cents: wo.invoiceCents ?? (wo.invoiceAmount !== null ? wo.invoiceAmount * 100 : null),
    });
  }
  const names = <T extends { id: string; name: string }>(list: T[]) => list.sort((a, b) => a.name.localeCompare(b.name));
  const used = <K extends "vendorId" | "assignedToId">(idKey: K, nameKey: "vendor" | "assignee") => {
    const m = new Map<string, string>();
    for (const c of cards) if (c[idKey] && c[nameKey]) m.set(c[idKey]!, c[nameKey]!);
    return names([...m].map(([id, name]) => ({ id, name })));
  };
  const team = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.orgId, orgId), eq(users.active, true), isStaff));
  return {
    cards,
    buildings: names(locs.filter((l) => !l.parentId).map((l) => ({ id: l.id, name: l.name }))),
    vendors: used("vendorId", "vendor"),
    team: names(team),
    categories: [...new Set(cards.map((c) => c.category).filter((c): c is string => !!c))].sort(),
  };
}
