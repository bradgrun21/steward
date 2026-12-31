import { getSession } from "@/lib/auth";
import { invoiceActivity } from "@/lib/invoice-activity";

export async function GET(request: Request) {
  const session = await getSession();
  if (
    !session ||
    session.user.role !== "admin" ||
    session.hidden.includes("invoices") ||
    new URL(request.url).searchParams.get("org") !== session.org.id
  )
    return new Response(null, { status: 403 });
  return Response.json(await invoiceActivity(session.org.id, session.org.timezone), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
