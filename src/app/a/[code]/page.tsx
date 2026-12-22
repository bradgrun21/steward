import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ReportForm } from "@/components/report-form";
import { getDb, schema } from "@/db";
import { getSession } from "@/lib/auth";
import { guideTargets } from "@/lib/guide-data";
import { guideHref } from "@/lib/guides";
import { inventoryScope } from "@/lib/inventory";
import { verifiedInventory } from "@/lib/inventory-data";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Report a problem" };

const { assets, organizations } = schema;

// QR labels stay public. Only authorized, signed-in staff see the guide link.
export default async function AssetQrPage({ params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) notFound();
  const db = await getDb();
  const [row] = await db
    .select({ asset: assets, org: organizations })
    .from(assets)
    .innerJoin(organizations, eq(organizations.id, assets.orgId))
    .where(eq(assets.code, code))
    .limit(1);
  if (!row) notFound();
  const [locs, session] = await Promise.all([locationOptions(row.org.id), getSession()]);
  let guides: string | undefined;
  if (session?.org.id === row.org.id && row.asset.status === "active" && row.asset.locationId) {
    const scope = await verifiedInventory(db, inventoryScope(session));
    const target = scope && (await guideTargets(db, scope)).find(t => t.type === "asset" && t.id === row.asset.id);
    if (target) guides = guideHref(target);
  }
  return (
    <ReportForm
      orgName={row.org.name}
      orgSlug={row.org.slug}
      locations={locs}
      guides={guides}
      asset={{
        code: row.asset.code,
        name: row.asset.name,
        location: locs.find((l) => l.id === row.asset.locationId)?.label,
      }}
    />
  );
}
