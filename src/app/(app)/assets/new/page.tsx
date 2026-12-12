import { AssetForm } from "@/components/asset-form";
import { Card, PageHeader } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Add asset" };

export default async function NewAsset() {
  const { org } = await requireSession();
  return (
    <>
      <PageHeader title="Add asset" back={{ href: "/assets", label: "Assets" }} />
      <Card className="p-5">
        <AssetForm locations={await locationOptions(org.id)} />
      </Card>
    </>
  );
}
