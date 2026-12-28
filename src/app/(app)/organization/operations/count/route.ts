import { getSession } from "@/lib/auth";
import { getDb } from "@/db";
import { replyCount } from "@/lib/contractor-replies";

// Returns zero outside the bound owner's own workspace. Never expose client details.
export async function GET() {
  const count = await replyCount(await getDb(), await getSession());
  return Response.json({ count }, { headers: { "Cache-Control": "private, no-store" } });
}
