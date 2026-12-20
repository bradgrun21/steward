import {getAsset} from "@/lib/asset-lookup";
import { StickerTask } from "@/components/sticker-task";
import { TaskForm } from "@/components/task-form";
import { aiConfigured } from "@/lib/nameplate";
import { Card, PageHeader } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { COMPLIANCE_TEMPLATES } from "@/lib/compliance-templates";
import { todayIn } from "@/lib/dates";
import { assetOptions, locationOptions, teamOptions, vendorOptions } from "@/lib/queries";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Add recurring task" };

export default async function NewTask({ searchParams }: { searchParams: Promise<{ asset?: string; research?:string; item?:string; template?: string; compliance?: string; from?: string }> }) {
  const { org,hidden } = await requireTab("maintenance");
  const [locations, assets, team, vendors, sp] = await Promise.all([
    locationOptions(org.id),
    assetOptions(org.id),
    teamOptions(org.id),
    vendorOptions(org.id),
    searchParams,
  ]);
  const template = COMPLIANCE_TEMPLATES.find((t) => t.key === sp.template);
  const sticker = sp.from === "sticker" && !template;
  const inspection = !!template || sticker || sp.compliance === "1";
  const unit=sp.asset&&sp.research&&!hidden.includes("assets")?await getAsset(org.id,sp.asset):undefined;
  const idea=unit?.appliedResearch.find(a=>a.topic==="Maintenance"&&a.run===sp.research&&String(a.index)===sp.item);
  const preset = template ? { ...template, compliance: true } : inspection ? { compliance: true, intervalValue: 1, intervalUnit: "year" as const, leadDays: 30 } : idea ? {title:idea.note.slice(0,150),instructions:idea.note} : undefined;
  return (
    <>
      <PageHeader
        title={inspection ? "Add required inspection" : "Add recurring task"}
        subtitle={idea ? "Suggested from equipment research. Confirm the interval and first due date before saving." : template ? "Check the schedule and set when it's next due." : sticker ? "Start from a photo of the inspection sticker or certificate." : undefined}
        back={{ href: inspection ? "/upkeep?show=code" : "/upkeep", label: "Recurring work" }}
      />
      <Card className="p-5">
        {sticker ? (
          <StickerTask ai={aiConfigured()} trades={tradesFor(org)} vendors={vendors} locations={locations} assets={assets} team={team} presetAssetId={sp.asset} today={todayIn(org.timezone)} />
        ) : (
        <TaskForm trades={tradesFor(org)} vendors={vendors} locations={locations} assets={assets} team={team} presetAssetId={sp.asset} preset={preset} today={todayIn(org.timezone)} />
        )}
      </Card>
    </>
  );
}
