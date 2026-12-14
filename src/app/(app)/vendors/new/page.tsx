import { VendorForm } from "@/components/vendor-form";
import { Card, PageHeader } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Add vendor" };

export default async function NewVendor() {
  const { org } = await requireTab("vendors");
  const sites = (await locationOptions(org.id)).filter((l) => !l.parentId);
  return (
    <>
      <PageHeader title="Add vendor" back={{ href: "/vendors", label: "Vendors" }} />
      <Card className="p-5">
        <VendorForm sites={sites} />
      </Card>
    </>
  );
}
