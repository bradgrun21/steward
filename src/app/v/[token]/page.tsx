import { notFound } from "next/navigation";
import { vendorAccept, vendorAddTech, vendorComplete, vendorDecline } from "@/app/actions/vendor-portal";
import { showPhone } from "@/lib/brief-rules";
import { techsFor } from "@/lib/job-techs";
import { ActionForm, Submit } from "@/components/action-form";
import { fileInputClass } from "@/components/documents-card";
import { PhotoInput } from "@/components/photo-input";
import { Card, Detail, Field, PriorityBadge, inputClass } from "@/components/ui";
import { formatDate, formatSchedule, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { loadVendorJob } from "@/lib/vendor-portal";
import { ensureListToken } from "@/lib/visit";

export const metadata = { title: "Service request", robots: { index: false, follow: false } };

export default async function VendorJobPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const job = await loadVendorJob(token);
  if (!job) notFound();
  const { wo, vendor, org, asset } = job;
  const focus = job.focus.filter((f) => !f.done);
  const location = (await locationOptions(org.id)).find((l) => l.id === wo.locationId)?.label;
  const closed = wo.status === "done" || wo.status === "cancelled";
  const today = todayIn(org.timezone);
  const listToken = await ensureListToken(vendor);
  const techs = await techsFor(wo.id);

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-8">
      <p className="text-sm font-medium text-slate-500">
        {org.name} · Service request #{wo.number}
      </p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">{wo.title}</h1>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
        For {vendor.name} <PriorityBadge priority={wo.priority} />
      </p>

      <Card className="mt-5 p-5">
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
          {wo.nte !== null && <Detail label="Not to exceed">${wo.nte.toLocaleString("en-US")} without approval</Detail>}
        </dl>
        {asset?.notes && <p className="mt-4 whitespace-pre-wrap border-t border-slate-100 pt-4 text-sm text-slate-700">{asset.notes}</p>}
        {wo.photos.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {wo.photos.map((p) => (
              <a key={p} href={`/v/${token}/photo/${p}`} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/v/${token}/photo/${p}`} alt="Photo of the problem" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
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
                      <a key={p} href={`/v/${token}/photo/${p}`} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/v/${token}/photo/${p}`} alt="Focus item photo" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
                      </a>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </Card>
      )}

      {!closed && (
        <p className="mt-4 text-sm">
          <a href={`/visit/${listToken}`} className="font-medium text-brand hover:underline">
            See your full list and the map
          </a>
          <span className="text-slate-500"> — every open job for {org.name}, and where each one is.</span>
        </p>
      )}

      {closed && (
        <Card className="mt-5 p-5 text-sm text-slate-700">This job is closed. Thank you.</Card>
      )}

      {!closed && wo.vendorStatus === "sent" && (
        <>
          <Card className="mt-5 p-5">
            <h2 className="font-semibold">Accept and schedule</h2>
            <ActionForm action={vendorAccept.bind(null, token)} className="mt-3 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
                <Field label="Date on site">
                  <input name="date" type="date" required min={today} className={`${inputClass} min-w-0 appearance-none`} />
                </Field>
                <Field label="Time (optional)">
                  <input name="time" type="time" className={`${inputClass} min-w-0 appearance-none`} />
                </Field>
              </div>
              <Submit className="w-full">Accept job</Submit>
            </ActionForm>
          </Card>
          <Card className="mt-5 p-5">
            <h2 className="font-semibold">Can&apos;t take it?</h2>
            <ActionForm action={vendorDecline.bind(null, token)} className="mt-3 space-y-3">
              <input name="reason" maxLength={500} placeholder="Reason (optional)" aria-label="Reason" className={inputClass} />
              <Submit variant="secondary">Decline</Submit>
            </ActionForm>
          </Card>
        </>
      )}

      {!closed && wo.vendorStatus === "accepted" && (
        <Card className="mt-5 p-5">
          <div id="who" data-who>
            <h2 className="font-semibold">Who else needs this to do the job?</h2>
            <p className="mt-1 text-sm text-slate-600">
              Add the technician who will be there. We&apos;ll send them the job details and ask them for pictures when the work is done.
              Their link can&apos;t reschedule or close the job.
            </p>
            {techs.length > 0 && (
              <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100 text-sm">
                {techs.map((t) => (
                  <li key={t.id} className="py-2" data-tech={t.name}>
                    <span className="font-medium text-slate-900">{t.name}</span>
                    <span className="text-slate-600"> · {[t.phone ? showPhone(t.phone.slice(1)) : null, t.email].filter(Boolean).join(" · ")} · has the details</span>
                  </li>
                ))}
              </ul>
            )}
            <ActionForm action={vendorAddTech.bind(null, token)} className="mt-3 space-y-3">
              <Field label="Name">
                <input name="name" maxLength={80} required autoComplete="off" className={inputClass} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
                <Field label="Mobile number">
                  <input name="phone" type="tel" inputMode="tel" autoComplete="off" placeholder="(956) 555-0100" className={inputClass} />
                </Field>
                <Field label="Email (optional)">
                  <input name="email" type="email" autoComplete="off" className={inputClass} />
                </Field>
              </div>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" name="agreed" className="mt-0.5 h-4 w-4 rounded border-slate-300" />
                <span>They agreed to get a text about this job. Message and data rates may apply; they can reply STOP at any time.</span>
              </label>
              <Submit variant="secondary" className="w-full">Send them the job</Submit>
            </ActionForm>
          </div>
        </Card>
      )}

      {!closed && wo.vendorStatus === "accepted" && (
        <Card className="mt-5 p-5">
          <p className="rounded-lg bg-brand-soft px-3 py-2 text-sm font-medium text-brand-dark">
            Scheduled for {wo.scheduledFor ? formatSchedule(wo.scheduledFor) : "a date to be confirmed"}
          </p>
          <h2 className="mt-4 font-semibold">Report the work complete</h2>
          <ActionForm action={vendorComplete.bind(null, token)} className="mt-3 space-y-3">
            <Field label="What did you do?">
              <textarea name="notes" rows={4} required className={inputClass} />
            </Field>
            <Field label="Inspection report or other paperwork (optional)">
              <input name="reportFile" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className={fileInputClass} />
            </Field>
            <PhotoInput name="photos" label="Add photos of the finished work" />
            <p className="text-sm text-slate-600">Send your invoice to your contact at {org.name} the way you usually do.</p>
            <Submit className="w-full">Mark complete</Submit>
          </ActionForm>
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-slate-600">Need to reschedule or cancel?</summary>
            <ActionForm action={vendorAccept.bind(null, token)} className="mt-3 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="New date">
                  <input name="date" type="date" required min={today} className={`${inputClass} min-w-0 appearance-none`} />
                </Field>
                <Field label="Time (optional)">
                  <input name="time" type="time" className={`${inputClass} min-w-0 appearance-none`} />
                </Field>
              </div>
              <Submit variant="secondary">Reschedule</Submit>
            </ActionForm>
            <ActionForm action={vendorDecline.bind(null, token)} className="mt-3">
              <Submit variant="link-danger" confirm="Hand this job back?">I can no longer do this job</Submit>
            </ActionForm>
          </details>
        </Card>
      )}

      {!closed && wo.vendorStatus === "declined" && (
        <Card className="mt-5 p-5 text-sm text-slate-700">You declined this job. Thanks for letting us know.</Card>
      )}
      {!closed && wo.vendorStatus === "completed" && (
        <Card className="mt-5 p-5 text-sm text-slate-700">
          <p className="font-semibold text-slate-900">Reported complete. Thank you.</p>
          <p className="mt-1">The facilities team will review the work and close the job.</p>
          {wo.invoiceAmount !== null && <p className="mt-1">Invoice total: ${wo.invoiceAmount.toLocaleString("en-US")}</p>}
        </Card>
      )}
    </main>
  );
}
