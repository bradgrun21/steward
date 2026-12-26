import Link from "next/link";
import { asanaAction } from "@/app/actions/asana";
import { ActionForm, Submit } from "@/components/action-form";
import { inputClass } from "@/components/ui";
import type { AsanaItem } from "@/db/schema";
import { version } from "@/lib/asana-review";
import type { reviewChoices } from "@/lib/asana-series";
import { formatDate, formatDateTime } from "@/lib/dates";

type Entry = Pick<AsanaItem, "id" | "gid" | "data">;
export function RecurringReviews({
  rows,
  choices,
  workspace,
  revision,
  zone,
}: {
  rows: Entry[];
  choices: Awaited<ReturnType<typeof reviewChoices>>;
  workspace: string;
  revision: string;
  zone: string;
}) {
  if (!rows.length) return null;
  const base = "/events/asana?item=";
  return (
    <details className="mb-4 rounded-2xl border border-amber-200 bg-amber-50">
      <summary className="cursor-pointer p-4 font-semibold text-amber-950">
        {rows.length} recurring Asana{" "}
        {rows.length === 1 ? "task needs" : "tasks need"} review
      </summary>
      <div className="space-y-3 px-3 pb-3">
        {rows.map(({ id, gid, data }) => {
          const issue = data.recurringReview!;
          const options = choices.filter((o) =>
            issue.expected.some(
              (e) => e.source === o.source && e.series === o.series,
            ),
          );
          const fields = (
            <>
              <input type="hidden" name="revision" value={revision} />
              <input type="hidden" name="item" value={id} />
              <input type="hidden" name="version" value={version(data)} />
            </>
          );
          return (
            <article
              key={id}
              className="space-y-3 rounded-xl bg-white p-4 text-sm wrap-anywhere"
            >
              <div>
                <Link
                  className="st-link text-base font-semibold"
                  href={base + id}
                >
                  {data.title} ›
                </Link>
                <p className="mt-1 text-slate-600">
                  {[
                    data.due ? "Due " + formatDate(data.due) : "No due date",
                    data.assignee,
                    ...data.projects,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div>
                {issue.expected.map((e) => (
                  <p key={e.source} className="font-medium">
                    {[
                      e.title,
                      e.campus,
                      e.day ? formatDate(e.day) : "Date unknown",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ))}
                <p className="mt-1 text-amber-900">{issue.reason}</p>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                <a
                  className="st-link"
                  target="_blank"
                  rel="noreferrer"
                  href={"https://app.asana.com/1/" + workspace + "/task/" + gid}
                >
                  Open in Asana ↗
                </a>
                {issue.eventId && (
                  <Link className="st-link" href={"/events/" + issue.eventId}>
                    View event ›
                  </Link>
                )}
                {issue.linkedItem && (
                  <Link className="st-link" href={base + issue.linkedItem}>
                    See existing link ›
                  </Link>
                )}
                <Link className="st-link" href={base + id}>
                  Full review ›
                </Link>
              </div>
              {options.length > 0 ? (
                <ActionForm
                  action={asanaAction.bind(null, "approve")}
                  className="flex flex-wrap items-end gap-2"
                >
                  {fields}
                  <input type="hidden" name="kind" value="event" />
                  <input type="hidden" name="scope" value="one" />
                  <input type="hidden" name="title" value={data.title} />
                  <input type="hidden" name="resolveRecurring" value="1" />
                  <label className="min-w-0 flex-1 basis-60 font-medium">
                    Link to an existing checklist
                    <select
                      required
                      name="choice"
                      defaultValue=""
                      className={inputClass + " mt-1 min-w-0"}
                    >
                      <option disabled value="">
                        Choose event and date
                      </option>
                      {options.map((o) => (
                        <option key={o.task} value={o.event + "/" + o.task}>
                          {formatDateTime(o.at, zone)} · {o.title} · {o.campus}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Submit
                    name="approved"
                    value="yes"
                    confirm="Attach this Asana task to the selected checklist? Only this occurrence will change."
                  >
                    Link task
                  </Submit>
                </ActionForm>
              ) : (
                <p className="text-slate-600">
                  No unlinked checklist dates are available. Use Full review to
                  choose another event.
                </p>
              )}
              <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-3">
                <ActionForm action={asanaAction.bind(null, "skipReview")}>
                  {fields}
                  <Submit variant="secondary">Skip until next sync</Submit>
                </ActionForm>
                <ActionForm action={asanaAction.bind(null, "dismissReview")}>
                  {fields}
                  <Submit
                    variant="link-danger"
                    className="py-2"
                    confirm="Move this task to Dismissed? You can restore it there. Asana stays unchanged."
                  >
                    Dismiss
                  </Submit>
                </ActionForm>
              </div>
            </article>
          );
        })}
      </div>
    </details>
  );
}
