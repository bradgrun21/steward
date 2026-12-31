"use server";

import { and, eq, isNotNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { baseUrl } from "@/lib/base-url";
import { readFilter } from "@/lib/invoice-filter";
import { confirmExport, prepareExport, changeAccounting } from "@/lib/invoice-export";
import { requireAdmin } from "@/lib/auth";
import { tradesFor } from "@/lib/constants";
import { parseDate, parseMoney, readTable, uploadedText } from "@/lib/csv";
import type { ActionState } from "@/lib/form";
import { locationOptions } from "@/lib/queries";

const { organizations, workOrders, workOrderEvents, vendors, assets } = schema;

export async function downloadBatch(query:string, key:string) {
  return prepareExport(await requireAdmin(),readFilter(Object.fromEntries(new URLSearchParams(query))),key,await baseUrl());
}

export async function markExported(batchId:string): Promise<ActionState> {
  const result=await confirmExport(await requireAdmin(),batchId);
  revalidatePath("/invoices");
  return result;
}

export async function setAccounting(id:string, key:string, _prev:ActionState, fd:FormData):Promise<ActionState> {
  const result=await changeAccounting(await requireAdmin(),id,key,String(fd.get("accounting") ?? ""));
  revalidatePath("/invoices");
  return result;
}

const key = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Loads past invoices from a spreadsheet. Each row becomes a finished work
 * order, so price history works from the first day.
 */
export async function importInvoices(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  if (fd.get("confirmedInBooks") !== "yes") return {error:"Confirm these past invoices are already in accounting."};
  let text: string | null;
  try {
    text = await uploadedText(fd.get("file"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!text) return { error: "Choose a spreadsheet file (CSV)." };
  const table = readTable(text);
  for (const need of ["date", "description", "amount"]) {
    if (!table.headers.includes(need)) return { error: `The file needs a "${need}" column. Download the template to see the layout.` };
  }
  if (table.rows.length > 2000) return { error: "Import up to 2,000 rows at a time." };

  const db = await getDb();
  const [vendorRows, assetRows, locs, existing] = await Promise.all([
    db.select().from(vendors).where(eq(vendors.orgId, org.id)),
    db.select().from(assets).where(eq(assets.orgId, org.id)),
    locationOptions(org.id),
    db
      .select({ title: workOrders.title, amount: workOrders.invoiceAmount, date: workOrders.invoiceDate })
      .from(workOrders)
      .where(and(eq(workOrders.orgId, org.id), isNotNull(workOrders.invoiceAmount))),
  ]);
  const vendorByName = new Map(vendorRows.map((v) => [key(v.name), v.id]));
  const assetByName = new Map<string, (typeof assetRows)[number]>();
  for (const a of assetRows) {
    assetByName.set(key(a.name), a);
    assetByName.set(key(a.code), a);
  }
  const locByName = new Map<string, string>();
  for (const l of locs) {
    if (!locByName.has(key(l.name))) locByName.set(key(l.name), l.id);
    locByName.set(key(l.label), l.id);
    locByName.set(key(l.label.replace(" › ", " > ")), l.id);
  }
  const tradeByName = new Map(tradesFor(org).map((c) => [key(c), c]));
  const seen = new Set(existing.map((e) => `${key(e.title)}|${e.amount}|${e.date}`));

  type Good = {
    title: string;
    date: string;
    amount: number;
    cents: number;
    vendor: string;
    category: string | null;
    assetId: string | null;
    locationId: string | null;
    invoiceNumber: string | null;
    notes: string | null;
  };
  const good: Good[] = [];
  const skipped: string[] = [];
  let duplicates = 0;
  for (const r of table.rows) {
    const date = parseDate(r.get("date", "invoice date", "bill date"));
    const title = r.get("description", "memo", "work").slice(0, 200);
    const money = parseMoney(r.get("amount", "total"));
    if (!date) skipped.push(`line ${r.line} (date not understood)`);
    else if (!title) skipped.push(`line ${r.line} (no description)`);
    else if (money === null) skipped.push(`line ${r.line} (amount not understood)`);
    else {
      const amount = Math.round(money);
      const dupe = `${key(title)}|${amount}|${date}`;
      if (seen.has(dupe)) {
        duplicates++;
        continue;
      }
      seen.add(dupe);
      const asset = assetByName.get(key(r.get("asset", "equipment"))) ?? null;
      good.push({
        title,
        date,
        amount,
        cents: Math.round(money * 100),
        vendor: r.get("vendor").slice(0, 120),
        category: tradeByName.get(key(r.get("trade", "category"))) ?? asset?.category ?? null,
        assetId: asset?.id ?? null,
        locationId: locByName.get(key(r.get("location", "building", "site"))) ?? asset?.locationId ?? null,
        invoiceNumber: r.get("invoice number", "invoice", "bill no", "invoice no").slice(0, 60) || null,
        notes: r.get("notes").slice(0, 2000) || null,
      });
    }
  }

  let newVendors = 0;
  if (good.length) {
    await db.transaction(async (tx) => {
      // vendors named in the file that we don't know yet
      for (const g of good) {
        if (!g.vendor || vendorByName.has(key(g.vendor))) continue;
        const [v] = await tx
          .insert(vendors)
          .values({ orgId: org.id, name: g.vendor, trades: g.category ? [g.category] : [] })
          .returning({ id: vendors.id });
        vendorByName.set(key(g.vendor), v.id);
        newVendors++;
      }
      const [{ first }] = await tx
        .update(organizations)
        .set({ nextWorkOrderNumber: sql`${organizations.nextWorkOrderNumber} + ${good.length}` })
        .where(eq(organizations.id, org.id))
        .returning({ first: sql<number>`${organizations.nextWorkOrderNumber} - ${good.length}` });
      for (let i = 0; i < good.length; i += 200) {
        const inserted = await tx
          .insert(workOrders)
          .values(
            good.slice(i, i + 200).map((g, j) => {
              const when = new Date(`${g.date}T12:00:00Z`);
              return {
                orgId: org.id,
                number: Number(first) + i + j,
                title: g.title,
                description: g.notes,
                status: "done" as const,
                source: "staff" as const,
                createdById: user.id,
                createdAt: when,
                completedAt: when,
                category: g.category,
                assetId: g.assetId,
                locationId: g.locationId,
                vendorId: g.vendor ? vendorByName.get(key(g.vendor))! : null,
                invoiceAmount: g.amount,
                invoiceCents: g.cents,
                invoiceNumber: g.invoiceNumber,
                invoiceDate: g.date,
                // these are already in the books
                invoiceAccounting: "yes" as const,
                photos: [],
              };
            }),
          )
          .returning({ id: workOrders.id });
        await tx.insert(workOrderEvents).values(
          inserted.map((w) => ({
            orgId: org.id,
            workOrderId: w.id,
            userId: user.id,
            type: "created" as const,
            body: "Imported from a past invoice",
          })),
        );
      }
    });
  }
  revalidatePath("/", "layout");
  const parts = [`Imported ${good.length} invoice${good.length === 1 ? "" : "s"}.`];
  if (newVendors) parts.push(`Added ${newVendors} new vendor${newVendors === 1 ? "" : "s"}.`);
  if (duplicates) parts.push(`Left out ${duplicates} already in the system.`);
  if (skipped.length) {
    parts.push(`Skipped ${skipped.length}: ${skipped.slice(0, 8).join(", ")}${skipped.length > 8 ? " and more" : ""}.`);
  }
  return good.length || duplicates ? { ok: parts.join(" ") } : { error: `Nothing was imported. ${parts.slice(1).join(" ")}` };
}
