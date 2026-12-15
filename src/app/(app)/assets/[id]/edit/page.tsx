import { notFound } from "next/navigation";
import { AssetForm } from "@/components/asset-form";
import { Card, PageHeader } from "@/components/ui";
import { getAsset } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { locationOptions } from "@/lib/queries";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Edit asset" };

export default async function EditAsset({ params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireTab("assets");
  const asset = await getAsset(org.id, (await params).id);
  if (!asset) notFound();
  return (
    <>
      <PageHeader title="Edit asset" back={{ href: `/assets/${asset.id}`, label: asset.name }} />
      <Card className="p-5">
        <AssetForm trades={tradesFor(org)} asset={asset} locations={await locationOptions(org.id)} />
      </Card>
    </>
  );
}
