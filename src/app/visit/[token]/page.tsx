import Link from "next/link";
import { notFound } from "next/navigation";
import { PinMap, PinNumber } from "@/components/pin-map";
import { PrintButton } from "@/components/print-button";
import { Card } from "@/components/ui";
import { VendorTeam } from "@/components/vendor-team";
import { teamFor } from "@/lib/vendor-team";
import { formatDate, formatSchedule, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";
import { loadVisit, vendorByListToken, type VisitLine } from "@/lib/visit";

export const metadata = { title: "Visit list", robots: { index: false, follow: false } };

const JOB_STATE = {
  sent: "Waiting for you to accept",
  accepted: "Scheduled",
  completed: "Reported complete, being checked",
  declined: "Declined",
} as const;

export default async function VisitListPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const row = await vendorByListToken(token);
  if (!row) notFound();
  const { vendor, org } = row;
  const [visit, locs, team] = await Promise.all([loadVisit(vendor), locationOptions(org.id), teamFor(vendor)]);
  const place = new Map(locs.map((l) => [l.id, l.label]));
  const img = (name: string) => `/visit/${token}/photo/${name}`;
  const empty = visit.jobs.length === 0 && visit.upcoming.length === 0;

  const line = ({ n, focus }: VisitLine) => (
    <li key={focus.id} className="flex break-inside-avoid items-start gap-3 py-3">
      <PinNumber n={n} waiting={!!focus.vendorDoneAt} />
      <div className="min-w-0 flex-1">
        <p className={`whitespace-pre-wrap text-sm ${focus.vendorDoneAt ? "text-slate-500" : "text-slate-900"}`}>{focus.note || "See photo"}</p>
        {focus.photos.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {focus.photos.map((p) => (
              <a key={p} href={img(p)} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img(p)} alt="Photo of the item" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
              </a>
            ))}
          </div>
        )}
        {focus.vendorDoneAt && (
          <p className="mt-1 text-xs font-semibold text-emerald-800">You marked this done. The facilities team will check it.</p>
        )}
      </div>
      {/* a box to tick by hand on the printed copy */}
      <span className="hidden h-6 w-6 shrink-0 rounded border-2 border-slate-900 print:block" />
    </li>
  );

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8 print:max-w-none print:py-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-slate-500">{org.name}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Visit list for {vendor.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {empty
              ? "Nothing is open for you right now."
              : `${visit.count} thing${visit.count === 1 ? "" : "s"} to take care of, as of ${formatDate(todayIn(org.timezone))}. The numbers match the pins on the map.`}
          </p>
        </div>
        {!empty && (
          <div className="no-print">
            <PrintButton />
          </div>
        )}
      </div>

      <VendorTeam kind="visit" token={token} team={team} what="this list" />

      {visit.maps.length > 0 && (
        <div className="mt-5 space-y-5">
          {visit.maps.map(({ map, pins }) => (
            <PinMap key={map.id} src={img(map.image)} name={map.name} pins={pins} />
          ))}
        </div>
      )}

      {visit.jobs.map(({ n, wo, lines }) => (
        <Card key={wo.id} className="mt-5 p-5 print:border-0 print:p-0 print:shadow-none">
          <div className="flex break-inside-avoid items-start gap-3">
            <PinNumber n={n} waiting={wo.vendorStatus === "completed"} />
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold text-slate-900">{wo.title}</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Job #{wo.number}
                {wo.locationId && place.get(wo.locationId) && <> · {place.get(wo.locationId)}</>}
                {wo.scheduledFor ? <> · On site {formatSchedule(wo.scheduledFor)}</> : wo.dueDate && <> · Needed by {formatDate(wo.dueDate)}</>}
                {wo.vendorStatus && <> · {JOB_STATE[wo.vendorStatus]}</>}
              </p>
              {wo.description && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-800">{wo.description}</p>}
              {wo.photos.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {wo.photos.map((p) => (
                    <a key={p} href={img(p)} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={img(p)} alt="Photo of the job" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
                    </a>
                  ))}
                </div>
              )}
              <Link href={`/v/${wo.vendorToken}`} className="no-print mt-2 inline-block text-sm font-medium text-brand hover:underline">
                {wo.vendorStatus === "sent" ? "Accept and schedule this job" : wo.vendorStatus === "accepted" ? "Reschedule, or report the whole job complete" : "Open this job"}
              </Link>
            </div>
          </div>
          {lines.length > 0 && <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">{lines.map(line)}</ul>}
        </Card>
      ))}

      {visit.upcoming.map(({ task, lines }) => (
        <Card key={task.id} className="mt-5 p-5 print:border-0 print:p-0 print:shadow-none">
          <h2 className="font-semibold text-slate-900">Coming up: {task.title}</h2>
          <p className="mt-0.5 text-xs text-slate-500">Next visit due {formatDate(task.nextDueDate)}. These have been added for it so far.</p>
          <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">{lines.map(line)}</ul>
        </Card>
      ))}

      {!empty && (
        <p className="mt-6 text-xs text-slate-500">
          Items stay on this list and the map until the facilities team has checked the work.
        </p>
      )}
    </main>
  );
}
