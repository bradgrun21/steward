import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { Decide, Standing, money } from "@/components/client-parts";
import { Card, Detail, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireClient } from "@/lib/auth";
import { clientJob } from "@/lib/client-view";
import { formatSchedule } from "@/lib/dates";
import { priceHistory } from "@/lib/pricing";

export const metadata = { title: "Job" };

export default async function ClientJobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sent?: string }> }) {
  const { org, user, preview } = await requireClient();
  const job = await clientJob(org.id, (await params).id);
  if (!job) notFound();
  const sent = (await searchParams).sent === "1";
  const day = (d: Date) => d.toLocaleDateString("en-US", { timeZone: org.timezone, month: "long", day: "numeric", year: "numeric" });
  const pending = job.approvalStatus === "pending";
  const decides = pending && (preview || user.canApprove);
  let similar = null;
  if (decides) {
    const db = await getDb();
    const [wo] = await db.select().from(schema.workOrders).where(and(eq(schema.workOrders.id, job.id), eq(schema.workOrders.orgId, org.id)));
    const past = wo ? await priceHistory(wo) : null;
    similar = past && { low: past.low, high: past.high };
  }
  return (
    <>
      <PageHeader title={job.title} back={{ href: "/client", label: "Home" }} subtitle={`#${job.number}${job.where ? ` · ${job.where}` : ""}`} />
      {sent && (
        <p role="status" className="mb-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          Sent. The facilities team has it, and this page will show where it stands.
        </p>
      )}
      <div className="grid items-start gap-6 md:grid-cols-[1fr_18rem]">
        <Card className="p-5">
          <Standing job={job} />
          {decides && <Decide job={job} limit={org.defaultNte} similar={similar} />}
          {job.description && <p className="mt-4 whitespace-pre-line text-slate-800">{job.description}</p>}
          {job.photos.length > 0 && (
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {job.photos.map((p, i) => (
                <a key={p} href={`/client/photo/${job.id}/${p}`} target="_blank" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/client/photo/${job.id}/${p}`} alt={`Photo ${i + 1} of ${job.photos.length}`} loading="lazy" className="aspect-square w-full rounded-xl border border-slate-200 object-cover" />
                </a>
              ))}
            </div>
          )}
          {!job.description && !job.photos.length && <p className="mt-4 text-sm text-slate-500">No notes or photos on this job.</p>}
        </Card>
        <Card className="p-5">
          <dl className="space-y-4">
            <Detail label={job.pmTaskId ? "Opened" : "Reported"}>{day(job.createdAt)}</Detail>
            {job.approvalStatus === "approved" && job.approvedAt && (
              <Detail label="Approved">{`${day(job.approvedAt)}${job.nte ? `, up to ${money(job.nte)}` : ""}`}</Detail>
            )}
            {job.scheduledFor && <Detail label="Visit">{formatSchedule(job.scheduledFor)}</Detail>}
            {job.vendor && <Detail label="Vendor">{job.vendor}</Detail>}
            {job.status === "done" && job.completedAt && <Detail label="Finished">{day(job.completedAt)}</Detail>}
            {job.cost !== null && <Detail label="Cost">{money(job.cost)}</Detail>}
          </dl>
        </Card>
      </div>
    </>
  );
}
