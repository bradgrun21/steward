import { and, eq, isNotNull, lte, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { BookItem } from "@/db/schema";
import { monthsAfter } from "./book";

const { bookItems } = schema;

export async function listBook(orgId: string): Promise<BookItem[]> {
  const db = await getDb();
  return db.select().from(bookItems).where(eq(bookItems.orgId, orgId)).limit(5000);
}

export async function getBookItem(orgId: string, id: string): Promise<BookItem | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const db = await getDb();
  const [row] = await db.select().from(bookItems).where(and(eq(bookItems.id, id), eq(bookItems.orgId, orgId)));
  return row ?? null;
}

/** How many tags and certificates are overdue, and how many more fall due in the next 30 days. */
export async function bookDue(orgId: string, today: string): Promise<{ overdue: number; soon: number }> {
  const db = await getDb();
  const [r] = await db
    .select({
      overdue: sql<number>`count(*) filter (where ${bookItems.dueDate} < ${today})`,
      soon: sql<number>`count(*) filter (where ${bookItems.dueDate} >= ${today})`,
    })
    .from(bookItems)
    .where(and(eq(bookItems.orgId, orgId), isNotNull(bookItems.dueDate), lte(bookItems.dueDate, monthsAfter(today, 1))));
  return { overdue: Number(r?.overdue ?? 0), soon: Number(r?.soon ?? 0) };
}

/** Entries that have been pinned on a map, for the shutoffs and safety view. */
export async function pinnedBook(orgId: string): Promise<BookItem[]> {
  const db = await getDb();
  return db.select().from(bookItems).where(and(eq(bookItems.orgId, orgId), isNotNull(bookItems.pinMapId)));
}
