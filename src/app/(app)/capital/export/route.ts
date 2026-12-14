import { getSession } from "@/lib/auth";
import { capitalPlan } from "@/lib/capital";
import { toCsv } from "@/lib/csv";
import { todayIn } from "@/lib/dates";

// A fixed-asset list for an accountant or a board: what each unit cost, when
// it went into service, and where it stands on a straight-line schedule.
export async function GET() {
  const session = await getSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  if (session.hidden.includes("capital")) return new Response("Not allowed", { status: 403 });
  const today = todayIn(session.org.timezone);
  const plan = await capitalPlan(session.org.id, today);
  const n = (v: number | null) => (v === null ? "" : Math.round(v * 100) / 100);
  const csv = toCsv([
    ["Unit", "Label code", "Category", "Location", "In service (year)", "Cost", "Cost basis", "Expected life (years)", "Depreciation per year", "Depreciated so far", "Book value", "Replace (year)", "Replacement cost", "Billed work, last 3 years", "Billed work, all time"],
    ...[...plan.rows, ...plan.incomplete].map((r) => [
      r.name,
      r.code,
      r.category,
      r.location ?? "",
      r.inService ?? "",
      n(r.cost),
      r.cost === null ? "" : r.costEstimated ? "Replacement cost (price paid not entered)" : "Price paid",
      r.life ?? "",
      n(r.perYear),
      r.cost !== null && r.bookValue !== null ? n(r.cost - r.bookValue) : "",
      n(r.bookValue),
      r.due ?? "",
      n(r.replacement),
      n(r.repairs3),
      n(r.repairsAll),
    ]),
  ]);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="fixed-assets-${today}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
