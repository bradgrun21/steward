import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { getSession } from "@/lib/auth";
import { fileResponse, readDocument } from "@/lib/uploads";

// The uploaded copy of a utility bill, private to the organisation.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const [bill] = await db
    .select()
    .from(schema.utilityBills)
    .where(and(eq(schema.utilityBills.id, id), eq(schema.utilityBills.orgId, session.org.id)));
  const file = bill?.storedName ? await readDocument(session.org.id, bill.storedName) : null;
  if (!file) return new Response("Not found", { status: 404 });
  return fileResponse(file, `bill-${bill.periodEnd}.${bill.storedName!.split(".").pop()}`);
}
