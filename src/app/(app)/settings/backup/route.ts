import { getSession } from "@/lib/auth";
import { backupStream } from "@/lib/backup";
import { todayIn } from "@/lib/dates";

// One zip with every record and every stored file for the organisation.
export async function GET() {
  const session = await getSession();
  if (!session) return new Response("Not signed in", { status: 401 });
  if (session.user.role !== "admin") return new Response("Not allowed", { status: 403 });
  const { org } = session;
  return new Response(await backupStream(org), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="steward-backup-${org.slug}-${todayIn(org.timezone)}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
