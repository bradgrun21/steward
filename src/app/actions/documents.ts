"use server";

import { checkBill } from "@/lib/watchdog";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { isValidDate } from "@/lib/dates";
import { cents, oneOf, optional, str, type ActionState } from "@/lib/form";
import { dollars } from "@/lib/money";
import { readReportSoon } from "@/lib/report-reader";
import { saveDocument } from "@/lib/uploads";

const { documents, workOrders, workOrderEvents } = schema;

export async function addDocument(workOrderId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireSession();
  const db = await getDb();
  const [wo] = await db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.id, workOrderId), eq(workOrders.orgId, org.id)));
  if (!wo) return { error: "That work order no longer exists." };

  const kind = oneOf(fd, "kind", ["invoice", "report", "other"] as const, "other");
  const invoiceDate = str(fd, "invoiceDate");
  if (invoiceDate && !isValidDate(invoiceDate)) return { error: "The invoice date isn't valid." };
  const exact = cents(fd, "amount");
  const amount = exact === null ? null : Math.round(exact / 100);
  if (str(fd, "amount") && exact === null) return { error: "The amount isn't a valid number." };

  let file;
  try {
    file = await saveDocument(org.id, fd.get("file"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!file && !(kind === "invoice" && amount !== null)) return { error: "Choose a file to upload." };

  if (file) {
    await db.insert(documents).values({ orgId: org.id, workOrderId: wo.id, kind, ...file, uploadedById: user.id });
  }
  if (kind === "invoice") {
    await db
      .update(workOrders)
      .set({
        invoiceAmount: amount ?? wo.invoiceAmount,
        invoiceCents: exact ?? wo.invoiceCents,
        invoiceNumber: optional(fd, "invoiceNumber", 60) ?? wo.invoiceNumber,
        invoiceDate: invoiceDate || wo.invoiceDate,
      })
      .where(eq(workOrders.id, wo.id));
  }
  await db.insert(workOrderEvents).values({
    orgId: org.id,
    workOrderId: wo.id,
    userId: user.id,
    type: "comment",
    body:
      kind === "invoice"
        ? `Recorded an invoice${amount !== null ? ` for ${dollars(exact!)}` : ""}${file ? ` (${file.filename})` : ""}`
        : `Attached ${kind === "report" ? "an inspection report" : "a file"}: ${file!.filename}`,
  });
  if (kind === "invoice") await checkBill(org.id, wo.id);
  if (kind === "report" && file && wo.pmTaskId) readReportSoon(org.id, wo.id, file.storedName);
  revalidatePath("/", "layout");
  return { ok: "Saved" };
}

export async function removeDocument(id: string, _prev: ActionState): Promise<ActionState> {
  const { org } = await requireSession();
  const db = await getDb();
  await db.delete(documents).where(and(eq(documents.id, id), eq(documents.orgId, org.id)));
  revalidatePath("/", "layout");
  return { ok: "Removed" };
}
