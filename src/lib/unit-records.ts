import { and, eq, or, ne, desc, sql, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import { getDb, schema } from "@/db";
import type { Entry } from "./unit-health";

export async function unitRecords(orgId: string, id: string, timezone: string): Promise<Entry[]> {
  return (await fleetRecords(orgId, [id], timezone)).get(id) ?? [];
}

export async function fleetRecords(orgId: string, ids: string[], timezone: string) {
  const result = new Map<string, Entry[]>();
  if (!ids.length) return result;
  const { workOrders: w, invoiceLines: l, invoiceLineAssets: s } = schema;
  const db = await getDb();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
  const records = await db
    .select({
      id: w.id,
      jobUnit: w.assetId,
      number: w.number,
      title: w.title,
      pm: w.pmTaskId,
      source: w.source,
      due: w.dueDate,
      created: w.createdAt,
      completed: w.completedAt,
      status: w.status,
      date: w.invoiceDate,
      total: w.invoiceCents,
      amount: w.invoiceAmount,
      line: l.id,
      unit: l.assetId,
      // Only inherit the job’s unit when the entire invoice has no unit assignments.
      unallocated: sql<boolean>`not exists (
        select 1 from invoice_lines x where x.work_order_id = ${w.id} and x.org_id = ${orgId}
        and (x.asset_id is not null or exists (
          select 1 from invoice_line_assets y where y.line_id = x.id and y.org_id = ${orgId}
        ))
      )`,
      text: l.description,
      cents: l.amountCents,
      share: s.shareCents,
      shared: s.assetId,
    })
    .from(w)
    .leftJoin(l, and(eq(l.workOrderId, w.id), eq(l.orgId, orgId)))
    .leftJoin(s, and(eq(s.lineId, l.id), eq(s.orgId, orgId)))
    .where(
      and(
        eq(w.orgId, orgId),
        ne(w.status, "cancelled"),
        ne(w.approvalStatus, "rejected"),
        or(inArray(w.assetId, ids), inArray(l.assetId, ids), inArray(s.assetId, ids)),
      ),
    )
    .orderBy(desc(w.createdAt));
  const wanted = new Set(ids);
  const groups = new Map<string, typeof records>();
  for (const row of records) {
    for (const id of new Set([row.jobUnit, row.unit, row.shared])) {
      if (!id || !wanted.has(id)) continue;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id)!.push(row);
    }
  }
  for (const [id, group] of groups) {
    const entries = new Map<string, Entry>();
    const allocated = new Set<string>();
    for (const r of group) {
      const assigned = r.shared === id || r.unit === id || (!!r.line && r.unallocated);
      if (!assigned && allocated.has(r.id)) continue;
      if (assigned) {
        allocated.add(r.id);
        entries.delete(r.id);
      }
      const line = assigned ? r.line : null;
      const completed = r.status === "done" && r.completed ? day.format(r.completed) : null;
      const description = line ? r.title + " · " + r.text : r.title;
      const cents = assigned
        ? r.shared
          ? r.share
          : r.cents
        : r.line
          ? null
          : (r.total ?? (r.amount === null ? null : r.amount * 100));
      const date = completed ?? r.date ?? day.format(r.created);
      const key = createHash("sha256")
        .update(JSON.stringify([r.id, line, description, cents]))
        .digest("hex");
      entries.set(line ?? r.id, {
        key,
        order: r.id,
        number: r.number,
        description,
        date,
        cents,
        pm: !!r.pm || r.source === "pm",
        due: r.due,
        completed,
      });
    }
    result.set(id, [...entries.values()]);
  }
  return result;
}
