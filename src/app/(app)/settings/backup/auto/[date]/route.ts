import { getSession } from "@/lib/auth";
import { readBackup } from "@/lib/auto-backup";

// One night's automatic copy of the organisation's records.
export async function GET(_req: Request, { params }: { params: Promise<{ date: string }> }) {
  const session = await getSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  if (session.user.role !== "admin") return new Response("Not allowed", { status: 403 });
  const { date } = await params;
  const file = await readBackup(session.org.id, date);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="steward-records-${session.org.slug}-${date}.json.gz"`,
      "Cache-Control": "no-store",
    },
  });
}
