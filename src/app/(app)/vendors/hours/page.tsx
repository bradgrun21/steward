import Link from "next/link";
import { handleVisit, saveHours } from "@/app/actions/office-hours";
import { ActionForm, Submit } from "@/components/action-form";
import { OfficeEmail } from "@/components/office-email";
import { ChangeForm, WeeklyForm } from "@/components/office-forms";
import { Card, PageHeader, secondaryButtonClass } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { formatDate, formatDateTime, formatSchedule, todayIn } from "@/lib/dates";
import { emailConfigured } from "@/lib/notify";
import { officeDraft } from "@/lib/office-conflicts";
import { blankWeek, dayNames, hoursLabel, type Week } from "@/lib/office-hours";
import { officeRecipient, reviewLabel, reviewVersion } from "@/lib/office-review";
import { needsReview, officeConflicts, officeSites, readSchedule, type ReviewRow } from "@/lib/office-store";

export const metadata = { title: "Office hours" };

function weekSummary(week: Week, fallback: string) {
  const groups: { start: number; end: number; label: string }[] = [];
  for (const i of [1, 2, 3, 4, 5, 6, 0]) {
    const hours = week[i];
    if (!hours) continue;
    const label = hoursLabel(hours), last = groups[groups.length - 1];
    if (last && last.label === label && (last.end + 1) % 7 === i) last.end = i;
    else groups.push({ start: i, end: i, label });
  }
  return groups.map(({start, end, label}) =>
    dayNames[start].slice(0, 3) + (end === start ? "" : "–" + dayNames[end].slice(0, 3)) + " " + label
  ).join(" · ") || fallback;
}

function VisitRow({ row, name, zone }: { row: ReviewRow; name: string; zone: string }) {
  const { vendor, issue, state } = row;
  const handled = !needsReview(row), version = reviewVersion(name, row);
  const phone = vendor.phone?.replace(/[^+0-9]/g, "");
  const to = officeRecipient(row);
  const reason = issue.reason === "location" ? "Confirm the building. Hours differ by location."
    : issue.reason === "closed" ? "Office closed"
    : issue.reason === "verify" ? `Check arrival time · Office open ${hoursLabel(issue.hours)}`
    : `Outside office hours · ${hoursLabel(issue.hours)}`;
  const fields = <>
    <input type="hidden" name="key" value={row.key} />
    <input type="hidden" name="version" value={version} />
    <input type="hidden" name="state" value={state ?? ""} />
  </>;
  return (
    <article className="min-w-0 break-words px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="font-semibold text-slate-950">{vendor.name}</h3>
        <p className="text-sm font-medium text-slate-700">
          {row.scheduled ? "Scheduled" : "Expected"} · {formatSchedule(row.at)}
        </p>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        <Link className="font-medium text-brand hover:underline" href={row.href}>{row.title}</Link>
        {row.site && <> · {row.site}</>}
      </p>
      <p className={`mt-1 text-sm ${handled ? "text-slate-500" : "font-medium text-amber-800"}`}>
        {reason}{issue.change?.note && issue.reason !== "location" && <> · {issue.change.note}</>}
      </p>
      {state && <p className={`mt-2 text-sm font-semibold ${handled ? "text-emerald-800" : "text-amber-800"}`}>
        {reviewLabel(state)}{row.updatedAt && <> · {formatDateTime(row.updatedAt, zone)}</>}
      </p>}
      {!handled && <>
        {state && <p className="mt-1 text-sm text-slate-600">Check delivery or confirm with the vendor. A second email is blocked.</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {phone && <a href={`tel:${phone}`} className={secondaryButtonClass}>Call {vendor.phone}</a>}
          {!state && to && emailConfigured() &&
            <OfficeEmail key={version} to={to} visitKey={row.key} version={version} draft={officeDraft(name, row)} />}
          {!state && !to && issue.reason !== "location" &&
            <Link className="text-sm font-medium text-brand hover:underline" href={`/vendors/${vendor.id}`}>Update vendor email</Link>}
          {!state && to && !emailConfigured() &&
            <span className="text-sm text-slate-600">Email sending is off. Contact {to} directly.</span>}
        </div>
      </>}
      {state !== "sent" && state !== "verified" &&
        <ActionForm action={handleVisit} className="mt-2 flex flex-wrap items-center gap-2">
          {fields}
          {!state ? <>
            <Submit name="action" value="contacted" variant="secondary">Mark contacted</Submit>
            <Submit name="action" value="access" variant="secondary">Access arranged</Submit>
          </> : handled ?
            <Submit name="action" value="undo" variant="secondary">Undo</Submit> :
            <Submit name="action" value="verified" variant="secondary">I confirmed with the vendor</Submit>}
        </ActionForm>}
    </article>
  );
}

export default async function OfficeHoursPage({ searchParams }: { searchParams: Promise<{ checked?: string }> }) {
  const { org } = await requireAdmin();
  const today = todayIn(org.timezone);
  const [schedule, sites, search] = await Promise.all([readSchedule(org.id), officeSites(org.id), searchParams]);
  const { settings, revision } = schedule;
  const changes = settings.changes.filter(c => c.through >= today);
  const rows = await officeConflicts(org.id, today, 30, true, schedule);
  const pending = rows.filter(needsReview), handled = rows.filter(r => !needsReview(r));
  const configured = changes.length || Object.values(settings.weeks).some(week => week.some(Boolean));
  const visit = (row: ReviewRow) => <VisitRow key={row.key} row={row} name={org.name} zone={org.timezone} />;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Office hours" subtitle={`${org.name} · ${org.timezone}`} back={{href:"/vendors", label:"Vendors"}} />
      <div className="space-y-5">
        <Card className="overflow-hidden">
          <details key={revision}>
            <summary className="cursor-pointer px-4 py-4 font-semibold text-brand sm:px-5">Add a closure or special hours</summary>
            <div className="px-4 pb-5 sm:px-5"><ChangeForm sites={sites} today={today} revision={revision} /></div>
          </details>
          {changes.map(change => (
            <details className="border-t border-slate-100" key={revision + change.id}>
              <summary className="cursor-pointer p-4 text-sm sm:px-5">
                <strong>{formatDate(change.from)}{change.through !== change.from && <> – {formatDate(change.through)}</>}</strong>
                {" · "}{hoursLabel(change.hours)}
                <span className="mt-1 block text-slate-600">
                  {change.site ? sites.find(s => s.id === change.site)?.name ?? "Building removed" : "All buildings"}
                  {change.note && <> · {change.note}</>}
                </span>
              </summary>
              <div className="px-4 pb-5 sm:px-5">
                <ChangeForm sites={sites} today={today} revision={revision} change={change} />
                <ActionForm action={saveHours} className="mt-3">
                  <input type="hidden" name="revision" value={revision} />
                  <input type="hidden" name="id" value={change.id} />
                  <Submit name="action" value="remove" variant="link-danger"
                    confirm="Remove this change and recheck visits? No email will be sent.">Remove change</Submit>
                </ActionForm>
              </div>
            </details>
          ))}
        </Card>
        <section id="visits" className="scroll-mt-24">
          {search.checked === "1" && <p role="status" className="mb-3 text-sm font-medium text-emerald-800">Hours saved. Visits checked.</p>}
          <h2 className="text-lg font-semibold text-slate-950">Vendor visits {pending.length > 0 && <>· {pending.length} to review</>}</h2>
          <p className="mt-1 text-sm text-slate-600">Next 30 days and upcoming special dates. Each email needs your approval. Visit dates stay unchanged.</p>
          <Card className="mt-3 divide-y divide-slate-100">
            {pending.length ? pending.map(visit) : (
              <p className="p-4 text-sm text-slate-600">{configured ? "No vendor visits need review." :
                "Add a closure or regular hours to check recurring visits and scheduled work orders."}</p>
            )}
            {handled.length > 0 && <details>
              <summary className="cursor-pointer p-4 text-sm font-semibold text-emerald-800">Handled · {handled.length}</summary>
              <div className="divide-y divide-slate-100">{handled.map(visit)}</div>
            </details>}
          </Card>
          <Link href="/maintenance/new" className="mt-3 inline-block text-sm font-semibold text-brand hover:underline">Add a recurring vendor visit</Link>
        </section>
        <section>
          <h2 className="font-semibold text-slate-950">Regular hours</h2>
          <p className="mt-1 text-sm text-slate-600">Set the client’s week, then adjust individual buildings as needed. Special dates take priority.</p>
          <Card className="mt-3 divide-y divide-slate-100">
            {[{ id: "", name: "All buildings" }, ...sites].map(site => {
              const week = settings.weeks[site.id] ?? blankWeek();
              return <details key={revision + site.id}>
                <summary className="cursor-pointer p-4 text-sm font-semibold text-slate-900">
                  {site.name}
                  <span className="mt-1 block font-normal text-slate-600">{weekSummary(week, site.id ? "Uses client hours" : "Not set")}</span>
                </summary>
                <div className="px-4 pb-4"><WeeklyForm site={site.id} revision={revision} week={week} /></div>
              </details>;
            })}
          </Card>
        </section>
      </div>
    </div>
  );
}
