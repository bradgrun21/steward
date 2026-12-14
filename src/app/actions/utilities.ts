"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { parseDate, parseMoney, parseNumber, readTable, uploadedText } from "@/lib/csv";
import { formatDate, isValidDate } from "@/lib/dates";
import { siteOf } from "@/lib/dispatch";
import { int, oneOf, optional, str, type ActionState, stillOn } from "@/lib/form";
import { ownedId } from "@/lib/queries";
import { saveDocument } from "@/lib/uploads";
import { DEFAULT_UNIT, UTILITY_LABEL, UTILITY_TRADE, UTILITY_TYPES, money, recheckAccount } from "@/lib/utilities";
import { createWorkOrder } from "@/lib/work-orders";

const { utilityAccounts, utilityBills, locations } = schema;

async function ownedAccount(orgId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const db = await getDb();
  const [a] = await db
    .select()
    .from(utilityAccounts)
    .where(and(eq(utilityAccounts.id, id), eq(utilityAccounts.orgId, orgId)));
  return a ?? null;
}

export async function saveAccount(id: string | null, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("utilities");
  const name = str(fd, "name", 120);
  if (!name) return { error: "Give the account a name, like “Main building electric”." };
  const type = oneOf(fd, "type", UTILITY_TYPES, "electric");
  const locationId = await ownedId(locations, org.id, str(fd, "siteId"));
  const values = {
    name,
    type,
    provider: optional(fd, "provider", 120),
    accountNumber: optional(fd, "accountNumber", 60),
    unit: str(fd, "unit", 20) || DEFAULT_UNIT[type],
    siteId: await siteOf(org.id, locationId),
    active: stillOn(fd, "active"),
  };
  const db = await getDb();
  let target = id;
  if (id) {
    const done = await db
      .update(utilityAccounts)
      .set(values)
      .where(and(eq(utilityAccounts.id, id), eq(utilityAccounts.orgId, org.id)))
      .returning({ id: utilityAccounts.id });
    if (!done.length) return { error: "That account no longer exists." };
  } else {
    const [a] = await db
      .insert(utilityAccounts)
      .values({ ...values, orgId: org.id })
      .returning({ id: utilityAccounts.id });
    target = a.id;
  }
  revalidatePath("/utilities", "layout");
  if (!id) redirect(`/utilities/${target}`);
  return { ok: "Saved" };
}

export async function addBill(accountId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("utilities");
  const account = await ownedAccount(org.id, accountId);
  if (!account) return { error: "That account no longer exists." };
  const periodEnd = str(fd, "periodEnd");
  if (!isValidDate(periodEnd)) return { error: "Enter the date the billing period ended." };
  const cost = parseMoney(str(fd, "cost"));
  if (cost === null) return { error: "Enter the bill total." };
  const usageText = str(fd, "usage");
  const usage = parseNumber(usageText);
  if (usageText && usage === null) return { error: "The usage isn't a valid number." };
  let file;
  try {
    file = await saveDocument(org.id, fd.get("file"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  const values = { periodEnd, days: int(fd, "days") || null, usage, cost: Math.round(cost * 100) };
  const db = await getDb();
  await db
    .insert(utilityBills)
    .values({ ...values, orgId: org.id, accountId: account.id, storedName: file?.storedName ?? null })
    .onConflictDoUpdate({
      target: [utilityBills.accountId, utilityBills.periodEnd],
      set: file ? { ...values, storedName: file.storedName } : values,
    });
  await recheckAccount(account.id);
  revalidatePath("/utilities", "layout");
  return { ok: "Bill saved" };
}

export async function importBills(accountId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("utilities");
  const account = await ownedAccount(org.id, accountId);
  if (!account) return { error: "That account no longer exists." };
  let text: string | null;
  try {
    text = await uploadedText(fd.get("file"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!text) return { error: "Choose a spreadsheet file (CSV)." };
  const table = readTable(text);
  if (table.rows.length > 600) return { error: "Import up to 600 bills at a time." };
  const good = new Map<string, { periodEnd: string; days: number | null; usage: number | null; cost: number }>();
  const skipped: string[] = [];
  for (const r of table.rows) {
    const periodEnd = parseDate(r.get("period end", "end date", "date", "bill date", "service to"));
    const cost = parseMoney(r.get("cost", "amount", "total"));
    if (!periodEnd) skipped.push(`line ${r.line} (date)`);
    else if (cost === null) skipped.push(`line ${r.line} (cost)`);
    else {
      const days = parseNumber(r.get("days"));
      good.set(periodEnd, {
        periodEnd,
        days: days ? Math.round(days) : null,
        usage: parseNumber(r.get("usage", "use", "consumption", account.unit)),
        cost: Math.round(cost * 100),
      });
    }
  }
  if (!good.size) {
    return { error: `Nothing was imported. The file needs "Period end" and "Cost" columns${skipped.length ? `; skipped ${skipped.slice(0, 5).join(", ")}` : ""}.` };
  }
  const db = await getDb();
  for (const b of good.values()) {
    await db
      .insert(utilityBills)
      .values({ ...b, orgId: org.id, accountId: account.id })
      .onConflictDoUpdate({ target: [utilityBills.accountId, utilityBills.periodEnd], set: b });
  }
  await recheckAccount(account.id);
  revalidatePath("/utilities", "layout");
  return {
    ok: `Imported ${good.size} bill${good.size === 1 ? "" : "s"}.${skipped.length ? ` Skipped ${skipped.length}: ${skipped.slice(0, 8).join(", ")}.` : ""}`,
  };
}

export async function deleteBill(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireTab("utilities");
  const db = await getDb();
  const gone = await db
    .delete(utilityBills)
    .where(and(eq(utilityBills.id, id), eq(utilityBills.orgId, org.id)))
    .returning({ accountId: utilityBills.accountId });
  if (gone.length) await recheckAccount(gone[0].accountId);
  revalidatePath("/utilities", "layout");
  return { ok: "Removed" };
}

/** Opens a work order to look into an unusually high bill. */
export async function investigateBill(id: string, _prev: ActionState): Promise<ActionState> {
  const { org, user } = await requireTab("utilities");
  const db = await getDb();
  const [row] = await db
    .select({ bill: utilityBills, account: utilityAccounts })
    .from(utilityBills)
    .innerJoin(utilityAccounts, eq(utilityAccounts.id, utilityBills.accountId))
    .where(and(eq(utilityBills.id, id), eq(utilityBills.orgId, org.id)));
  if (!row) return { error: "That bill no longer exists." };
  if (row.bill.workOrderId) redirect(`/work-orders/${row.bill.workOrderId}`);
  const { bill, account } = row;
  const wo = await createWorkOrder({
    orgId: org.id,
    title: `Unusually high ${UTILITY_LABEL[account.type].toLowerCase()} use: ${account.name}`,
    description: `${bill.flagReason ?? "Use is higher than normal"}.\n\nBill ending ${formatDate(bill.periodEnd)}: ${
      bill.usage?.toLocaleString("en-US") ?? "?"
    } ${account.unit}, ${money(bill.cost)}.\n\n${
      account.type === "water"
        ? "Check for running toilets, irrigation leaks or stuck valves, and read the meter with everything off."
        : "Check for equipment running around the clock, failed controls or schedule changes."
    }`,
    priority: "high",
    source: "staff",
    createdById: user.id,
    locationId: account.siteId,
    category: UTILITY_TRADE[account.type],
    base: await baseUrl(),
  });
  await db.update(utilityBills).set({ workOrderId: wo.id }).where(eq(utilityBills.id, bill.id));
  revalidatePath("/", "layout");
  redirect(`/work-orders/${wo.id}`);
}
