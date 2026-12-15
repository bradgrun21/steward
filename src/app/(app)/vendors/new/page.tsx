import { VendorForm } from "@/components/vendor-form";
import { Card, PageHeader } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { locationOptions } from "@/lib/queries";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Add vendor" };

export default async function NewVendor({ searchParams }: { searchParams: Promise<{ name?: string; phone?: string }> }) {
  const sp = await searchParams;
  const { org } = await requireTab("vendors");
  const sites = (await locationOptions(org.id)).filter((l) => !l.parentId);
  return (
    <>
      <PageHeader title="Add vendor" back={{ href: "/vendors", label: "Vendors" }} />
      <Card className="p-5">
        <VendorForm trades={tradesFor(org)} sites={sites} preset={{ name: sp.name?.slice(0, 200), phone: sp.phone?.slice(0, 40) }} />
      </Card>
    </>
  );
}
