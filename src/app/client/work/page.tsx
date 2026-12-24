import { JobRows } from "@/components/client-parts";
import { Card, PageHeader, Segmented } from "@/components/ui";
import { requireClient } from "@/lib/auth";
import { finishedWork, openWork } from "@/lib/client-view";

export const metadata = { title: "All work" };

export default async function ClientWork({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { org } = await requireClient();
  const done = (await searchParams).show === "finished";
  const jobs = done ? await finishedWork(org.id) : await openWork(org.id);
  const day = (d: Date) => d.toLocaleDateString("en-US", { timeZone: org.timezone, month: "short", day: "numeric", year: "numeric" });
  return (
    <>
      <PageHeader title="All work" />
      <Segmented
        label="Which work to show"
        className="mb-4 w-fit"
        items={[
          { href: "/client/work", label: "Open", current: !done },
          { href: "/client/work?show=finished", label: "Finished", current: done },
        ]}
      />
      <Card className="overflow-hidden">
        {jobs.length ? <JobRows jobs={jobs} day={day} /> : <p className="p-5 text-sm text-slate-500">{done ? "Finished work will show here." : "Nothing open right now."}</p>}
      </Card>
      {jobs.length === 200 && <p className="mt-3 text-sm text-slate-500">Showing the latest 200.</p>}
    </>
  );
}
