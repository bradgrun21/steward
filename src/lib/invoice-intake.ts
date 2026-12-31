import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { BillFile, BillRow } from "@/app/actions/invoice-upload";
import { readStoredBill } from "./bill-extraction";
import { withoutDraft } from "./inbound";

const { inboundFiles: files, billDrafts: drafts } = schema;
const staleBefore = () => new Date(Date.now() - 10 * 60_000);
const gone = { error: "That file is no longer waiting." };

/** Server-only. The admin action and automatic reader share this claim.
 * A slow model or a restart cannot hold a transaction open or duplicate drafts. */
export async function readWaitingInvoice(
  orgId: string,
  id: string,
  read = readStoredBill,
): Promise<BillFile> {
  const db = await getDb();
  const waiting = and(eq(files.id, id), eq(files.orgId, orgId), eq(files.status, "new"));
  const claim = await db.transaction(async (tx) => {
    const [file] = await tx.select().from(files).where(waiting).for("update");
    if (!file) return { result: gone };
    // Manual opening may race a completed background read. Return the edits,
    // not a second extraction of the original attachment.
    const previous = await tx.select().from(drafts)
      .where(and(eq(drafts.orgId, orgId), eq(drafts.inboundId, id)))
      .orderBy(asc(drafts.createdAt));
    if (previous.length) return {
      result: {
        storedName: file.storedName, filename: file.filename, message: previous[0].message,
        rows: previous.map((d) => ({ ...(d.row as unknown as BillRow), draftId: d.id, revision:d.revision })),
      },
    };
    if (file.readingAt && file.readingAt >= staleBefore()) {
      return { result: { error: "Steward is already reading this file. Refresh shortly." } };
    }
    const lease = new Date();
    await tx.update(files).set({ readingAt: lease, startedAt: lease, readError: null }).where(waiting);
    return { file, lease };
  });
  if (claim.result) return claim.result;

  const { filename, storedName, subject } = claim.file;
  const failed = async (error:string) => {
    await db.update(files).set({readError:error}).where(and(waiting,eq(files.readingAt,claim.lease)));
    return {error};
  };
  let bill: BillFile;
  try {
    bill = await read(orgId, { filename, storedName, subject });
  } catch {
    return failed("Reading interrupted. Retry this file.");
  }
  // Leave the lease for scheduled backoff. A manual retry can release a failed lease.
  if ("error" in bill) return failed(bill.error);
  if (!bill.rows.length) return failed("No invoices found. Check the attachment.");
  return db.transaction(async (tx) => {
    // Never resurrect a discarded file or publish the result of a stale lease.
    const [owned] = await tx.update(files).set({ readingAt: null, readyAt: new Date(), draftCount:bill.rows.length, readError:null })
      .where(and(waiting, eq(files.readingAt, claim.lease))).returning({ id: files.id });
    if (!owned) return gone;
    const saved = await tx.insert(drafts)
      .values(bill.rows.map(row => ({ orgId, inboundId: id, storedName, filename, row, message: bill.message })))
      .returning({ id: drafts.id });
    return { ...bill, rows: bill.rows.map((row, i) => ({ ...row, draftId: saved[i].id })) };
  });
}

let reading = false;

/** Keep provider requests bounded. The timer also picks up attachments left
 * behind by an interrupted request, including files from before deployment. */
export async function processWaitingInvoices(read = readStoredBill) {
  if (reading) return;
  reading = true;
  try {
    const db = await getDb();
    const queue = await db.select({ id: files.id, orgId: files.orgId }).from(files)
      .where(and(eq(files.status, "new"), withoutDraft(db),
        or(isNull(files.readingAt), lt(files.readingAt, staleBefore()))))
      .orderBy(sql`${files.readingAt} asc nulls first`, asc(files.createdAt))
      .limit(10);
    for (const file of queue) {
      try {
        await readWaitingInvoice(file.orgId, file.id, read);
      } catch {
        console.error("Invoice extraction interrupted. The attachment remains queued.");
      }
    }
  } catch {
    console.error("Could not check the invoice queue. Will retry shortly.");
  } finally {
    reading = false;
  }
}
