import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { UtilityBill } from "@/db/schema";
import { daysBetween } from "./dates";

const { utilityBills } = schema;

export const UTILITY_TYPES = ["electric", "water", "gas", "sewer", "trash", "other"] as const;
export type UtilityType = (typeof UTILITY_TYPES)[number];

export const UTILITY_LABEL: Record<UtilityType, string> = {
  electric: "Electric",
  water: "Water",
  gas: "Gas",
  sewer: "Sewer",
  trash: "Trash",
  other: "Other",
};

export const DEFAULT_UNIT: Record<UtilityType, string> = {
  electric: "kWh",
  water: "gal",
  gas: "therms",
  sewer: "gal",
  trash: "",
  other: "",
};

/** The trade a problem with this utility usually belongs to. */
export const UTILITY_TRADE: Record<UtilityType, string | null> = {
  electric: "Electrical",
  water: "Plumbing",
  gas: "Plumbing",
  sewer: "Plumbing",
  trash: null,
  other: null,
};

export function money(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function wholeMoney(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString("en-US")}`;
}

const perDay = (b: Pick<UtilityBill, "usage" | "days">) => (b.usage ?? 0) / (b.days && b.days > 0 ? b.days : 30);

/**
 * Decides whether a bill's usage is unusually high. It compares use per day
 * with the same month last year when there is one (weather makes that the
 * fair comparison), otherwise with the three bills before it.
 */
export function unusual(bill: Pick<UtilityBill, "periodEnd" | "usage" | "days">, earlier: UtilityBill[]): string | null {
  if (!bill.usage) return null;
  const mine = perDay(bill);
  const lastYear = earlier.find((b) => {
    const gap = daysBetween(b.periodEnd, bill.periodEnd);
    return b.usage && gap >= 345 && gap <= 385;
  });
  if (lastYear) {
    const pct = Math.round((mine / perDay(lastYear) - 1) * 100);
    return pct >= 25 ? `Use is ${pct}% higher than the same month last year` : null;
  }
  const recent = earlier
    .filter((b) => b.usage && b.periodEnd < bill.periodEnd)
    .slice(-3);
  if (recent.length < 3) return null;
  const avg = recent.reduce((s, b) => s + perDay(b), 0) / recent.length;
  const pct = Math.round((mine / avg - 1) * 100);
  return pct >= 40 ? `Use is ${pct}% higher than the previous three bills` : null;
}

/** Re-checks every bill on an account. Cheap: an account has a few dozen bills. */
export async function recheckAccount(accountId: string) {
  const db = await getDb();
  const bills = await db.select().from(utilityBills).where(eq(utilityBills.accountId, accountId)).orderBy(asc(utilityBills.periodEnd));
  for (let i = 0; i < bills.length; i++) {
    const reason = unusual(bills[i], bills.slice(0, i));
    if (reason !== bills[i].flagReason) {
      await db.update(utilityBills).set({ flagReason: reason }).where(eq(utilityBills.id, bills[i].id));
    }
  }
}

export async function accountBills(orgId: string, accountId: string): Promise<UtilityBill[]> {
  const db = await getDb();
  return db
    .select()
    .from(utilityBills)
    .where(and(eq(utilityBills.orgId, orgId), eq(utilityBills.accountId, accountId)))
    .orderBy(asc(utilityBills.periodEnd));
}
