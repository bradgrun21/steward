import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { BillRow } from "@/app/actions/invoice-upload";
import { draftFields, restoreChoices, duplicateEvidence } from "./bill-decisions";
import { refreshBillRows } from "./bill-extraction";

const { billDrafts: d } = schema;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const stale = {
  error: "Another tab or reviewer changed this draft. Reload before continuing.",
  conflict: true,
} as const;

export async function saveDraft(orgId: string, id: string, changes: BillRow, revision: number) {
  const fields = changes && draftFields(changes);
  if (
    !uuid.test(id) ||
    !Number.isSafeInteger(revision) ||
    !fields ||
    !Array.isArray(fields.items) ||
    JSON.stringify(fields).length > 200_000 ||
    [
      fields.vendor,
      fields.date,
      fields.amount,
      fields.invoiceNumber,
      fields.attachTo,
      fields.description,
      fields.trade,
      fields.vendorPhone,
      fields.vendorEmail,
      fields.vendorAddress,
    ].some((v) => typeof v !== "string") ||
    (fields.attachTo && !uuid.test(fields.attachTo)) ||
    (fields.locationOverride && fields.locationOverride !== "multiple" && !uuid.test(fields.locationOverride)) ||
    !["", "yes", "no", "unsure"].includes(fields.accounting ?? "") ||
    !["unknown", "invoice", "quote"].includes(fields.kind ?? "unknown") ||
    !["unknown", "work", "service"].includes(fields.scope ?? "unknown") ||
    fields.items.some(
      (i) =>
        !i ||
        typeof i.description !== "string" ||
        typeof i.amount !== "string" ||
        [i.roomIds, i.assetIds].some(
          (ids) => ids != null && (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")),
        ) ||
        typeof i.detail !== "string",
    )
  ) {
    return { error: "Check the draft fields. Changes have not been saved.", conflict: false } as const;
  }
  const db = await getDb();
  const where = and(eq(d.orgId, orgId), eq(d.id, id), eq(d.revision, revision));
  const [draft] = await db.select().from(d).where(where);
  if (!draft) return stale;
  const source = draft.row as unknown as BillRow;
  const same = fields.attachTo === source.attachTo && fields.vendor === source.vendor && fields.kind === source.kind;
  const row = {
    ...source,
    ...fields,
    ...restoreChoices(changes),
    duplicate: null,
    matches: undefined,
    reason: same && !fields.newOrder ? source.reason : "",
  };
  const [result] = await refreshBillRows(orgId, [row], db, [id]);
  const [saved] = await db
    .update(d)
    .set({ row, updatedAt: new Date(), revision: sql` ${d.revision} + 1` })
    .where(where)
    .returning({ revision: d.revision });
  return saved ? { revision: saved.revision, duplicate: result.duplicate, matches: result.matches } : stale;
}

// A reviewer choosing "Use existing" must still have that same copy to open after dismissal.
export async function dismissDraft(
  orgId: string,
  id: string,
  revision: number,
  keep?: { id: string; evidence: string },
) {
  const { billDrafts, inboundFiles } = schema;
  if (!uuid.test(id) || !Number.isSafeInteger(revision)) return false;
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx
      .select({ id: schema.organizations.id })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, orgId))
      .for("update");
    if (keep) {
      if (!uuid.test(keep.id) || keep.id === id) return false;
      const [current] = await tx
        .select()
        .from(billDrafts)
        .where(and(eq(billDrafts.id, id), eq(billDrafts.orgId, orgId), eq(billDrafts.revision, revision)))
        .for("update");
      if (!current) return false;
      await tx
        .select({ id: billDrafts.id })
        .from(billDrafts)
        .where(and(eq(billDrafts.id, keep.id), eq(billDrafts.orgId, orgId)))
        .for("update");
      await tx
        .select({ id: schema.workOrders.id })
        .from(schema.workOrders)
        .where(and(eq(schema.workOrders.id, keep.id), eq(schema.workOrders.orgId, orgId)))
        .for("update");
      const [checked] = await refreshBillRows(orgId, [current.row as unknown as BillRow], tx, [id]);
      if (!checked.matches?.some((m) => m.id === keep.id) || duplicateEvidence(checked) !== keep.evidence) return false;
    }
    const [gone] = await tx
      .delete(billDrafts)
      .where(and(eq(billDrafts.id, id), eq(billDrafts.orgId, orgId), eq(billDrafts.revision, revision)))
      .returning();
    if (!gone) return false;
    const [other] = await tx
      .select({ id: billDrafts.id })
      .from(billDrafts)
      .where(and(eq(billDrafts.orgId, orgId), eq(billDrafts.storedName, gone.storedName)))
      .limit(1);
    if (other) return;
    if (gone.inboundId)
      await tx
        .update(inboundFiles)
        .set({
          status: sql`case when ${inboundFiles.recordedCount} > 0 then 'used' else 'discarded' end`,
          readingAt: null,
        })
        .where(and(eq(inboundFiles.id, gone.inboundId), eq(inboundFiles.orgId, orgId), eq(inboundFiles.status, "new")));
    return gone.storedName;
  });
}
