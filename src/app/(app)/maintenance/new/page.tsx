import { TaskForm } from "@/components/task-form";
import { Card, PageHeader } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { COMPLIANCE_TEMPLATES } from "@/lib/compliance-templates";
import { todayIn } from "@/lib/dates";
import { assetOptions, locationOptions, teamOptions, vendorOptions } from "@/lib/queries";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Add recurring task" };

export default async function NewTask({ searchParams }: { searchParams: Promise<{ asset?: string; template?: string; compliance?: string }> }) {
  const { org } = await requireTab("maintenance");
  const [locations, assets, team, vendors, sp] = await Promise.all([
    locationOptions(org.id),
    assetOptions(org.id),
    teamOptions(org.id),
    vendorOptions(org.id),
    searchParams,
  ]);
  const template = COMPLIANCE_TEMPLATES.find((t) => t.key === sp.template);
  const inspection = !!template || sp.compliance === "1";
  const preset = template ? { ...template, compliance: true } : inspection ? { compliance: true, intervalValue: 1, intervalUnit: "year" as const, leadDays: 30 } : undefined;
  return (
    <>
      <PageHeader
        title={inspection ? "Add required inspection" : "Add recurring task"}
        subtitle={template ? "Check the schedule and set when it's next due." : undefined}
        back={inspection ? { href: "/upkeep?show=code", label: "Upkeep" } : { href: "/upkeep", label: "Upkeep" }}
      />
      <Card className="p-5">
        <TaskForm trades={tradesFor(org)} vendors={vendors} locations={locations} assets={assets} team={team} presetAssetId={sp.asset} preset={preset} today={todayIn(org.timezone)} />
      </Card>
    </>
  );
}
