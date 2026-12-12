import { TaskForm } from "@/components/task-form";
import { Card, PageHeader } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { assetOptions, locationOptions, teamOptions } from "@/lib/queries";

export const metadata = { title: "Add recurring task" };

export default async function NewTask({ searchParams }: { searchParams: Promise<{ asset?: string }> }) {
  const { org } = await requireSession();
  const [locations, assets, team, sp] = await Promise.all([
    locationOptions(org.id),
    assetOptions(org.id),
    teamOptions(org.id),
    searchParams,
  ]);
  return (
    <>
      <PageHeader title="Add recurring task" back={{ href: "/maintenance", label: "Maintenance" }} />
      <Card className="p-5">
        <TaskForm locations={locations} assets={assets} team={team} presetAssetId={sp.asset} today={todayIn(org.timezone)} />
      </Card>
    </>
  );
}
