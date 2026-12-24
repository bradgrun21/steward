"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import { addDays, formatDate } from "@/lib/dates";
import type { DayItem } from "@/lib/my-day";
import { updateEvent } from "@/app/actions/events";
import { addComment, updateWorkOrder } from "@/app/actions/work-orders";
import { ActionForm, Submit } from "./action-form";
import { PhotoInput } from "./photo-input";
import { inputClass } from "./ui";
import { Icon } from "./icon";

function Row({ job, today, work }: { job: DayItem; today: string; work: boolean }) {
  const [preparing, set] = useState(false);
  const event = job.event;
  const action = (op: string) => updateEvent.bind(null, event!.plan, event!.key, op);
  const fields = (
    <>
      <input name="myDay" type="hidden" value="1" />
      <input name="ref" type="hidden" value={job.id} />
    </>
  );
  const date = job.day && job.day !== today ? formatDate(job.day) : "";
  const when = [date, job.time].filter(Boolean).join(" · ") || (job.day ? "Today" : "No date");
  return (
    <article className="border-t border-slate-100 px-4 py-3">
      <div className="flex items-center gap-3">
        <Link className="min-w-0 flex-1 space-y-1" href={job.href}>
          <span
            className={
              "flex items-center gap-1.5 text-xs font-semibold " +
              (job.late || job.important ? "text-rose-800" : "text-teal-800")
            }
          >
            <Icon className="size-4" name={event ? "calendar" : job.kind === "schedule" ? "upkeep" : "work"} />
            {job.late ? "Overdue · " : ""}
            {when}
          </span>
          <span className="block text-[15px] font-semibold leading-snug wrap-anywhere">{job.title}</span>
          <span className="block text-xs leading-relaxed text-slate-600 wrap-anywhere">{job.detail}</span>
        </Link>
        {!job.canFinish && (
          <Link href={job.href} className="st-link py-2 text-sm">
            Open ›
          </Link>
        )}
      </div>
      {job.kind !== "schedule" && (
        <div className="mt-2 flex flex-wrap items-start justify-between gap-2">
          <details className="min-w-0 flex-1 text-sm">
            <summary className="cursor-pointer py-2 font-medium text-teal-800">Note, photo or issue</summary>
            <ActionForm action={event ? action("note") : addComment.bind(null, job.id)} className="space-y-2 pb-2">
              {fields}
              <textarea
                className={inputClass}
                rows={2}
                required={!!event}
                name={event ? "text" : "body"}
                aria-label="Progress note"
                placeholder={event ? "Add a note to this event" : "Add a work order update"}
              />
              {!event && <PhotoInput name="photos" onPreparingChange={set} />}
              {!preparing && <Submit variant="secondary">Save update</Submit>}
            </ActionForm>
            {event && (
              <ActionForm action={action("file")} className="my-2 space-y-2">
                {fields}
                <PhotoInput name="file" label="Add an event photo" multiple={false} onPreparingChange={set} />
                {!preparing && <Submit variant="secondary">Save photo</Submit>}
              </ActionForm>
            )}
            {work &&
              (event ? (
                <details className="mt-2">
                  <summary className="st-link cursor-pointer">Report an issue</summary>
                  <ActionForm action={action("order")} className="space-y-2 py-2">
                    {fields}
                    <input
                      name="title"
                      aria-label="Issue"
                      className={inputClass}
                      placeholder="What needs fixing?"
                      required
                      maxLength={200}
                    />
                    <textarea
                      className={inputClass}
                      name="description"
                      placeholder="Room and details"
                      aria-label="Issue details"
                    />
                    <Submit>Create linked work order</Submit>
                  </ActionForm>
                </details>
              ) : (
                <Link className="st-link" href="/work-orders/new">
                  Report a separate issue ›
                </Link>
              ))}
          </details>
          {job.canFinish && (
            <ActionForm action={event ? action("done") : updateWorkOrder.bind(null, job.id)}>
              {fields}
              <Submit
                variant="secondary"
                name={event ? "done" : "status"}
                value={event ? "yes" : "done"}
                confirm={
                  event?.shared
                    ? "This is shared. Mark it done for every linked event?"
                    : "Mark “" + job.title + "” done?"
                }
              >
                Done
              </Submit>
            </ActionForm>
          )}
        </div>
      )}
    </article>
  );
}

export function MyDay({ jobs, today, work }: { jobs: DayItem[]; today: string; work: boolean }) {
  const [view, select] = useState("Today");
  const [more, expand] = useState(false);
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && !document.querySelector("[data-my-day] details[open]")) router.refresh();
    };
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  const next = addDays(today, 7);
  const groups = [
    { name: "Today", list: jobs.filter((j) => j.day === today || !j.day) },
    { name: "Overdue", list: jobs.filter((j) => j.late) },
    { name: "Next 7 days", list: jobs.filter((j) => j.day && j.day > today && j.day <= next) },
  ];
  const list = groups.find((g) => g.name === view)!.list;
  const past = jobs.filter((j) => j.day && j.day < today).length;
  return (
    <section data-my-day className="st-panel mb-5 bg-white" aria-label="My Day">
      <div className="st-panel-head">
        <h2>My Day</h2>
        {work && (
          <Link className="st-link text-sm" href="/work-orders/new">
            + Report issue
          </Link>
        )}
      </div>
      <div className="flex gap-1 p-2 text-xs font-semibold">
        {groups.map((g) => (
          <button
            type="button"
            key={g.name}
            aria-pressed={view === g.name}
            onClick={() => {
              select(g.name);
              expand(false);
            }}
            className={
              "flex-1 rounded-xl px-1 py-3 " +
              (view === g.name
                ? "bg-brand text-white"
                : g.name === "Overdue" && g.list.length
                  ? "bg-rose-50 text-rose-800"
                  : "bg-slate-50 text-slate-700")
            }
          >
            {g.name} · {g.list.length}
          </button>
        ))}
      </div>
      {view === "Today" && past > 0 && (
        <button
          className="w-full bg-rose-50 px-4 py-2 text-left text-sm text-rose-900"
          onClick={() => {
            select("Overdue");
            expand(false);
          }}
        >
          {past} overdue from previous days ›
        </button>
      )}
      {list.length === 0 && (
        <p className="px-4 pb-5 pt-3 text-sm text-slate-600">
          {view === "Today"
            ? "No open assignments for today."
            : view === "Overdue"
              ? "Nothing overdue."
              : "No assignments in the next seven days."}
        </p>
      )}
      {list.slice(0, more ? undefined : 6).map((job) => (
        <Row key={job.id} job={job} today={today} work={work} />
      ))}
      {list.length > 6 && (
        <button className="st-link p-4 text-sm" onClick={() => expand(!more)}>
          {more ? "Show less" : "Show all " + list.length}
        </button>
      )}
    </section>
  );
}
