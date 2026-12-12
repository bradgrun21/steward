import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ReportForm } from "@/components/report-form";
import { getDb, schema } from "@/db";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Report a problem" };

export default async function ReportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await getDb();
  const [org] = await db.select().from(schema.organizations).where(eq(schema.organizations.slug, slug)).limit(1);
  if (!org) notFound();
  return <ReportForm orgName={org.name} orgSlug={org.slug} locations={await locationOptions(org.id)} />;
}
