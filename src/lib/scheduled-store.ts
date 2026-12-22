import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";

const { scheduledEmailEdits: edits, scheduledDeliveries: deliveries } = schema;

export type MailContent = { subject: string; text: string };
type DeliveryState = typeof deliveries.$inferSelect.state;

export async function readEmailEdits(orgId: string, ids: string[]): Promise<Map<string, MailContent>> {
  if (!ids.length) return new Map();
  const db = await getDb();
  const rows = await db.select({ id: edits.occurrenceId, subject: edits.subject, text: edits.body })
    .from(edits).where(and(eq(edits.orgId, orgId), inArray(edits.occurrenceId, ids)));
  return new Map(rows.map(({ id, subject, text }) => [id, { subject, text }]));
}

/** The action verifies admin, occurrence and content. Match both original fields
 * in the write itself so a concurrent change to either defeats a stale save. */
export async function writeEmailEdit(
  orgId: string, userId: string, id: string, day: string,
  expected: MailContent | null, body: MailContent | null,
): Promise<boolean> {
  const db = await getDb();
  const target = and(eq(edits.orgId, orgId), eq(edits.occurrenceId, id));
  const returning = { id: edits.occurrenceId };
  if (expected === null) {
    if (body === null) {
      const rows = await db.select(returning).from(edits).where(target);
      return rows.length === 0;
    }
    const rows = await db.insert(edits).values({
      orgId, occurrenceId: id, day, editorId: userId, subject: body.subject, body: body.text,
    }).onConflictDoNothing().returning(returning);
    return rows.length === 1;
  }

  const current = and(target, eq(edits.subject, expected.subject), eq(edits.body, expected.text));
  const rows = body === null
    ? await db.delete(edits).where(current).returning(returning)
    : await db.update(edits).set({
        subject: body.subject, body: body.text, editorId: userId, day, updatedAt: new Date(),
      }).where(current).returning(returning);
  return rows.length === 1;
}

export async function deliveryStates(orgId: string, keys: string[]): Promise<Map<string, DeliveryState>> {
  if (!keys.length) return new Map();
  const db = await getDb();
  const rows = await db.select({ key: deliveries.key, state: deliveries.state })
    .from(deliveries).where(and(eq(deliveries.orgId, orgId), inArray(deliveries.key, keys)));
  return new Map(rows.map(({ key, state }) => [key, state]));
}

/** Only the caller that wins this insert may contact the provider. */
export async function claimDelivery(orgId: string, key: string, day: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db.insert(deliveries).values({ orgId, key, day })
    .onConflictDoNothing().returning({ key: deliveries.key });
  return rows.length === 1;
}

/** Release only definite failures. Unconfirmed attempts stay claimed to avoid duplicate messages. */
export async function finishDelivery(orgId: string, key: string, state: "sent" | "failed" | "uncertain"): Promise<void> {
  const db = await getDb();
  const pending = and(eq(deliveries.orgId, orgId), eq(deliveries.key, key), eq(deliveries.state, "sending"));
  if (state === "failed") {
    await db.delete(deliveries).where(pending);
  } else {
    await db.update(deliveries).set({ state, updatedAt: new Date() }).where(pending);
  }
}
