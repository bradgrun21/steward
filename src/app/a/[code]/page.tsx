import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ReportForm } from "@/components/report-form";
import { getDb, schema } from "@/db";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Report a problem" };

const { assets, organizations } = schema;

// Where an asset's QR label points. Public: shows only the asset's name and
// location, plus the report form.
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
  const locs = await locationOptions(row.org.id);
  return (
    <ReportForm
      orgName={row.org.name}
      orgSlug={row.org.slug}
      locations={locs}
      asset={{
        code: row.asset.code,
        name: row.asset.name,
        location: locs.find((l) => l.id === row.asset.locationId)?.label,
      }}
    />
  );
}
