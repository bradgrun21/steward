import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { readInventoryPhoto } from "@/lib/inventory-photo";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return new Response("Sign in required", { status: 401, headers });
  const scope = inventoryScope(session);
  const photo = scope && await readInventoryPhoto(await getDb(), scope, (await params).id);
  if (!photo) return new Response("Not found", { status: 404, headers });
  return new Response(new Uint8Array(photo.data), { headers: { ...headers, "Content-Type": photo.mime } });
}
