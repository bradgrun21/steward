import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { ownerScope } from "@/lib/owner-scope";
import { rentReport } from "@/lib/rent-store";
import { paramsOf, selectRows, csv } from "@/lib/rent-view";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const db = await getDb();
  const scope = await ownerScope(await getSession(),db);
  if (!scope) return new Response(null,{status:404});
  const { rows, today } = await rentReport(db,scope);
  const f = paramsOf(Object.fromEntries(new URL(request.url).searchParams));
  return new Response(csv(selectRows(rows,f)), {headers:{
    "Content-Type":"text/csv; charset=utf-8",
    "Content-Disposition":'attachment; filename="Grun-Rank-Rent-' + today + '.csv"',
    "Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff",
  }});
}
