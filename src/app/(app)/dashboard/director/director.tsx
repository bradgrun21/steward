"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ActionForm, Submit } from "@/components/action-form";
import { inputClass } from "@/components/ui";
import { changeOwner } from "@/app/actions/director";
import { formatDate } from "@/lib/dates";
import type { DayItem } from "@/lib/my-day";
import { screen, workload, type Person } from "@/lib/director-view";

type Risk = {
  id: string;
  title: string;
  day: string;
  time: string;
  campus: string;
  status: string;
  detail: string;
  percent: number | null;
};
type Props = {
  people: Person[];
  jobs: DayItem[];
  today: string;
  risks: Risk[];
  calendar: boolean;
  work: boolean;
  admin: boolean;
  readOnly: boolean;
  stale: boolean;
};

function Job({
  job,
  today,
  people,
  readOnly,
}: {
  job: DayItem;
  today: string;
  people: Person[];
  readOnly: boolean;
}) {
  const person = people.find((p) => p.id === job.owner);
  const available = people.filter((p) => p.id !== job.owner && !p.hidden.includes(screen(job)));
  const name = person
    ? person.hidden.includes(screen(job))
      ? person.name + " · access needed"
      : person.name
    : job.owner
      ? "Inactive owner"
      : job.external
        ? "Vendor / visit"
        : "Unassigned";
  const due = job.day === today ? "Today" : job.day ? formatDate(job.day) : "No date";
  return (
    <article className="border-t border-slate-100 p-4">
      <Link className="block space-y-1 wrap-anywhere" href={job.href}>
        <span className={"block text-xs font-semibold " + (job.late ? "text-rose-800" : "text-teal-800")}>
          {[job.late ? "Overdue" : "", due, job.time, name].filter(Boolean).join(" · ")}
        </span>
        <span className="flex items-center justify-between gap-2 font-semibold">
          {job.title}
          <span aria-hidden="true">›</span>
        </span>
        <span className="block text-sm text-slate-600">{job.detail}</span>
      </Link>
      {!readOnly &&
        (job.kind === "schedule" ? (
          <Link className="st-link inline-block pt-2 text-sm" href={job.href}>
            Edit recurring schedule ›
          </Link>
        ) : (
          <details className="mt-2 text-sm">
            <summary className="st-link cursor-pointer py-1">{job.owner ? "Reassign" : "Assign staff"}</summary>
            {available.length ? (
              <ActionForm action={changeOwner} className="space-y-2 pt-2">
                <input type="hidden" name="id" value={job.id} />
                <input type="hidden" name="kind" value={job.kind} />
                <input type="hidden" name="previous" value={job.owner ?? ""} />
                <input type="hidden" name="shared" value={job.event?.shared ? "yes" : "no"} />
                <div className="flex gap-2">
                  <select
                    className={inputClass + " min-w-0 flex-1"}
                    name="owner"
                    aria-label="New owner"
                    defaultValue=""
                    required
                  >
                    <option value="" disabled>
                      Choose staff
                    </option>
                    {available.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <Submit
                    confirm={job.event?.shared ? "Change the owner for every event sharing this task?" : undefined}
                  >
                    Save
                  </Submit>
                </div>
                <p className="text-xs text-slate-600">
                  {job.event?.shared
                    ? "Applies to every linked date."
                    : job.kind === "event"
                      ? "Only this occurrence changes."
                      : "Changes the staff assignment only. Vendor and approval settings stay the same."}
                </p>
              </ActionForm>
            ) : (
              <p>No other staff have access to this work.</p>
            )}
          </details>
        ))}
    </article>
  );
}

export function Director({ people, jobs, today, risks, calendar, work, admin, readOnly, stale }: Props) {
  const router = useRouter();
  const [range, setRange] = useState("7 days"),
    [view, setView] = useState("Team"),
    [search, query] = useState(""),
    [limit, setLimit] = useState(20);
  const [kind, filter] = useState("All");
  const team = workload(jobs, people, today, range);
  const events = risks.filter((r) => r.day <= team.last);
  const selected = team.members.find((m) => m.id === view);
  const queues: Record<string, DayItem[]> = {
    "All work": team.jobs,
    Unassigned: team.unassigned,
    Overdue: team.overdue,
    Approvals: team.approval,
    "Vendor / visit": team.external,
  };
  const list = selected?.jobs ?? queues[view] ?? [];
  const metrics = [
    { label: "Team", count: team.members.length },
    { label: "All work", count: team.jobs.length },
    { label: "Overdue", count: team.overdue.length },
    { label: "Unassigned", count: team.unassigned.length },
    ...(work ? [{ label: "Approvals", count: team.approval.length }] : []),
    ...(calendar ? [{ label: "Events at risk", count: events.length }] : []),
  ];
  const max = Math.max(1, team.members[0]?.jobs.length ?? 1);
  const match = (s: string) => s.toLowerCase().includes(search.trim().toLowerCase());
  const filtered = list.filter(
    (j) =>
      (kind === "All" || kind === j.kind) &&
      match([j.title, j.detail, people.find((p) => p.id === j.owner)?.name].join(" ")),
  );
  const filteredEvents = events.filter((e) => match([e.title, e.campus, e.status, e.detail].join(" ")));
  function show(v: string) {
    setView(v);
    query("");
    setLimit(20);
    filter("All");
  }
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden && !document.querySelector("[data-director] details[open]")) router.refresh();
    }, 60000);
    return () => clearInterval(timer);
  }, [router]);
  const isRisk = view === "Events at risk";
  const length = isRisk ? filteredEvents.length : filtered.length;
  return (
    <div data-director className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center justify-between text-sm">
        <Link className="st-link" href="/dashboard">
          ‹ My Day
        </Link>
        <button className="st-link" onClick={() => router.refresh()}>
          Refresh
        </button>
      </div>
      <header className="st-group-header">
        <h1>Director Dashboard</h1>
        <div className="mt-3 flex flex-wrap gap-1 text-sm">
          {["Today", "7 days", "All dates"].map((r) => (
            <button
              key={r}
              aria-pressed={range === r}
              className={"rounded-xl px-4 py-2 font-medium " + (range === r ? "bg-brand text-white" : "bg-white")}
              onClick={() => {
                setRange(r);
                setLimit(20);
              }}
            >
              {r}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-700">
          {range === "7 days"
            ? formatDate(today) + " – " + formatDate(team.last)
            : range === "Today"
              ? formatDate(today)
              : "All open dates"}{" "}
          · Includes overdue and undated work.
        </p>
      </header>
      {readOnly && <p className="text-sm">Viewing a client organization. Open a record for details.</p>}
      {stale && calendar && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm">
          Calendar refresh failed. Event times may be out of date.
        </p>
      )}
      <nav className="grid grid-cols-3 gap-2 lg:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]" aria-label="Director views">
        {metrics.map((m) => (
          <button
            key={m.label}
            onClick={() => show(m.label)}
            aria-pressed={view === m.label}
            className={
              "rounded-2xl border p-3 text-left " +
              (view === m.label ? "border-teal-800 bg-teal-50 ring-1 ring-teal-800" : "border-slate-200 bg-white")
            }
          >
            <strong
              className={
                "block text-2xl " + (m.label === "Overdue" && m.count ? "text-rose-800" : "text-slate-900")
              }
            >
              {m.count}
            </strong>
            <span className="text-xs font-medium">{m.label}</span>
          </button>
        ))}
      </nav>
      <section className="st-panel bg-white">
        <div className="st-panel-head">
          <h2>{view === "Team" ? "Team workload" : (selected?.name ?? view)}</h2>
          {view !== "Team" && (
            <button className="st-link text-sm" onClick={() => show("Team")}>
              ‹ Team
            </button>
          )}
        </div>
        {view === "Team" ? (
          <>
            <p className="px-4 pt-3 text-xs text-slate-600">
              Open assignments by person. Select a name to review their work.
            </p>
            {team.members.map((m) => (
              <button
                key={m.id}
                className="block w-full border-b border-slate-100 p-4 text-left hover:bg-slate-50"
                onClick={() => show(m.id)}
              >
                <span className="flex items-center justify-between gap-3 text-sm font-semibold">
                  <span className="wrap-anywhere">{m.name}</span>
                  <span className="shrink-0">
                    {m.late > 0 && <span className="mr-3 text-xs text-rose-800">{m.late} overdue</span>}
                    {m.jobs.length} ›
                  </span>
                </span>
                <span className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-100">
                  <span className="bg-rose-600" style={{ width: (m.late / max) * 100 + "%" }} />
                  <span className="bg-teal-700" style={{ width: ((m.jobs.length - m.late) / max) * 100 + "%" }} />
                </span>
              </button>
            ))}
            {(["Unassigned", "Vendor / visit"] as const).map(
              (v) =>
                queues[v].length > 0 && (
                  <button
                    key={v}
                    className="flex w-full justify-between border-t border-slate-100 p-4 text-sm font-semibold text-teal-800"
                    onClick={() => show(v)}
                  >
                    {v}
                    <span>{queues[v].length} ›</span>
                  </button>
                ),
            )}
          </>
        ) : (
          <>
            <div className="space-y-2 p-4">
              <div className="flex flex-wrap gap-2">
                <input
                  type="search"
                  className={inputClass + " min-w-0 flex-1"}
                  value={search}
                  onChange={(e) => query(e.target.value)}
                  aria-label="Search this list"
                  placeholder={isRisk ? "Event or campus" : "Search work"}
                />
                {!isRisk && (
                  <select
                    className={inputClass + " max-w-36"}
                    aria-label="Work type"
                    value={kind}
                    onChange={(e) => filter(e.target.value)}
                  >
                    <option value="All">All types</option>
                    <option value="order">Work orders</option>
                    {calendar && <option value="event">Event tasks</option>}
                    <option value="schedule">Schedules</option>
                  </select>
                )}
              </div>
              <p className="text-xs text-slate-600">
                {length} {length === 1 ? "result" : "results"}
                {view === "Approvals"
                  ? admin
                    ? " · Open a request to review and approve."
                    : " · An administrator reviews these requests."
                  : isRisk
                    ? " · Events needing review, including unconfirmed setups."
                    : ""}
              </p>
            </div>
            {isRisk
              ? filteredEvents.slice(0, limit).map((e) => (
                  <Link
                    href={"/events/" + e.id}
                    key={e.id}
                    className="block space-y-1 border-t border-slate-100 p-4 text-sm wrap-anywhere"
                  >
                    <span className="block text-xs font-medium text-teal-800">
                      {formatDate(e.day)} · {e.time} · {e.campus}
                    </span>
                    <b className="block text-base">{e.title} ›</b>
                    <span className="block font-medium text-amber-800">
                      {e.status}
                      {e.percent !== null ? " · " + e.percent + "% setup" : ""}
                    </span>
                    <span className="block text-slate-600">{e.detail}</span>
                  </Link>
                ))
              : filtered
                  .slice(0, limit)
                  .map((job) => (
                    <Job
                      key={job.id + (job.owner ?? "")}
                      job={job}
                      people={people}
                      today={today}
                      readOnly={readOnly}
                    />
                  ))}
            {!length && <p className="px-4 pb-5 text-sm">Nothing here for these filters.</p>}
            {length > limit && (
              <button className="st-link p-4" onClick={() => setLimit(limit + 20)}>
                Show more
              </button>
            )}
          </>
        )}
      </section>
    </div>
  );
}
