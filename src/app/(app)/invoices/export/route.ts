import { getSession } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { toCsv } from "@/lib/csv";
import { todayIn } from "@/lib/dates";
import { filterInvoices, readFilter } from "@/lib/invoice-filter";
import { listInvoices } from "@/lib/invoices";

// A spreadsheet of bills that accounting software (QuickBooks, Xero and
// others) can import as vendor bills.
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  if (session.hidden.includes("invoices")) return new Response("Not allowed", { status: 403 });
  const onlyNew = new URL(req.url).searchParams.get("show") !== "all";
  const [listed, base] = await Promise.all([listInvoices(session.org.id, onlyNew), baseUrl()]);
  // the file holds what the screen was showing
  const rows = filterInvoices(listed, readFilter(Object.fromEntries(new URL(req.url).searchParams)));
  const csv = toCsv([
    ["Bill No", "Vendor", "Bill Date", "Amount", "Category", "Memo", "Location", "Work Order", "File"],
    ...rows.map((r) => [
      r.invoiceNumber ?? `WO-${r.number}`,
      r.vendor ?? "",
      r.date ?? "",
      r.amount.toFixed(2),
      r.category ?? "",
      r.title,
      r.location ?? "",
      r.number,
      r.file ? `${base}/docs/${r.file.id}` : "",
    ]),
  ]);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="bills-${todayIn(session.org.timezone)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
