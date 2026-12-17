import { notFound } from "next/navigation";
import { techAddPhotos } from "@/app/actions/vendor-portal";
import { ActionForm, Submit } from "@/components/action-form";
import { PhotoInput } from "@/components/photo-input";
import { Card, Detail, Field, PriorityBadge, inputClass } from "@/components/ui";
import { formatDate, formatSchedule } from "@/lib/dates";
import { loadTechJob } from "@/lib/job-techs";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Job details", robots: { index: false, follow: false } };

// What the technician's link opens: the job, what to look at, and a place to
// send pictures. It cannot accept, reschedule, bill or close anything.
export default async function TechJobPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const job = await loadTechJob(token);
  if (!job) notFound();
  const { wo, org, vendor, asset, tech } = job;
  const focus = job.focus.filter((f) => !f.done);
  const location = (await locationOptions(org.id)).find((l) => l.id === wo.locationId)?.label;
  const closed = wo.status === "done";
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-8">
      <p className="text-sm font-medium text-slate-500">
        {org.name} · Work order #{wo.number}
      </p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">{wo.title}</h1>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
        For {tech.name}
        {vendor && <> at {vendor.name}</>} <PriorityBadge priority={wo.priority} />
      </p>

      <Card className="mt-5 p-5">
        {wo.scheduledFor && (
          <p className="mb-4 rounded-lg bg-brand-soft px-3 py-2 text-sm font-medium text-brand-dark">Scheduled for {formatSchedule(wo.scheduledFor)}</p>
        )}
        {wo.description && <p className="mb-4 whitespace-pre-wrap text-sm text-slate-800">{wo.description}</p>}
        <dl className="grid grid-cols-2 gap-4">
          <Detail label="Location">{location}</Detail>
          <Detail label="Needed by">{wo.dueDate && formatDate(wo.dueDate)}</Detail>
          {asset && (
            <>
              <Detail label="Equipment">{asset.name}</Detail>
              <Detail label="Make / model">{[asset.manufacturer, asset.model].filter(Boolean).join(" ")}</Detail>
              {asset.serialNumber && <Detail label="Serial number">{asset.serialNumber}</Detail>}
            </>
          )}
        </dl>
        {asset?.notes && <p className="mt-4 whitespace-pre-wrap border-t border-slate-100 pt-4 text-sm text-slate-700">{asset.notes}</p>}
        {wo.photos.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {wo.photos.map((p) => (
              <a key={p} href={`/t/${token}/photo/${p}`} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/t/${token}/photo/${p}`} alt="Photo for this job" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
              </a>
            ))}
          </div>
        )}
      </Card>

      {focus.length > 0 && (
        <Card className="mt-5 p-5">
          <h2 className="font-semibold">Please focus on these this visit</h2>
          <ol className="mt-3 list-decimal space-y-3 pl-5 text-sm text-slate-800">
            {focus.map((f) => (
              <li key={f.id}>
                <span className="whitespace-pre-wrap">{f.note || "See photo"}</span>
                {f.photos.length > 0 && (
                  <span className="mt-2 flex flex-wrap gap-2">
                    {f.photos.map((p) => (
                      <a key={p} href={`/t/${token}/photo/${p}`} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/t/${token}/photo/${p}`} alt="Focus item photo" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
                      </a>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </Card>
      )}

      {closed ? (
        <Card className="mt-5 p-5 text-sm text-slate-700">This job is closed. Thank you.</Card>
      ) : (
        <Card className="mt-5 p-5">
          <div data-tech-photos>
            <h2 className="font-semibold">When the work is done, send pictures</h2>
            <p className="mt-1 text-sm text-slate-600">Add them here, or reply with them to the text you got.</p>
            <ActionForm action={techAddPhotos.bind(null, token)} className="mt-3 space-y-3">
              <PhotoInput name="photos" label="Add pictures of the finished work" />
              <Field label="Anything to pass along? (optional)">
                <textarea name="note" rows={2} maxLength={1000} className={inputClass} />
              </Field>
              <Submit className="w-full">Send pictures</Submit>
            </ActionForm>
          </div>
        </Card>
      )}
    </main>
  );
}
