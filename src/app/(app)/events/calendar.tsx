"use client";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { updateEvent } from "@/app/actions/events";
import { ActionForm } from "@/components/action-form";
import {
  calendarGroups,
  calendarLabel as label,
  moveDate,
  period,
  type CalendarRow,
  type EventMode,
} from "@/lib/event-calendar";
import css from "./calendar.module.css";

function Check({ job }: { job: CalendarRow["jobs"][number] }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={css.task}
      disabled={pending}
      aria-pressed={job.done}
      onClick={(e) => {
        if (
          job.shared &&
          !window.confirm(
            "Change completion for this shared task on all linked events?",
          )
        )
          e.preventDefault();
      }}
    >
      <span className={css.box} aria-hidden>
        {pending ? "…" : job.done ? "✓" : ""}
      </span>
      <span className={css.name}>{job.title}</span>
      <small>
        {[
          job.shared ? "Shared" : "",
          job.teardown ? "Teardown" : "",
          job.when,
          job.owner,
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
    </button>
  );
}

function Entry({ row, date }: { row: CalendarRow; date: string }) {
  const done = row.jobs.filter((t) => t.done).length;
  return (
    <article className={css.event}>
      <Link prefetch={false} className={css.head} href={"/events/" + row.id}>
        <span className={css.time}>
          {date > row.day && !row.allDay ? "Continues" : row.time}
        </span>
        <span className={css.info}>
          <strong>{row.title}</strong>
          <small>
            {[row.campus, row.location !== row.campus ? row.location : ""]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
        <span className={css.progress}>
          {row.jobs.length
            ? done + " / " + row.jobs.length + " done"
            : "No tasks"}{" "}
          <span aria-hidden>›</span>
        </span>
      </Link>
      {row.jobs.length > 0 && (
        <div className={css.tasks}>
          {row.jobs.map((job) => (
            <ActionForm
              key={job.id}
              action={updateEvent.bind(null, row.id, row.eventKey, "done")}
            >
              <input type="hidden" name="calendarView" value="1" />
              <input type="hidden" name="ref" value={job.id} />
              <input
                type="hidden"
                name="done"
                value={job.done ? "no" : "yes"}
              />
              <Check job={job} />
            </ActionForm>
          ))}
        </div>
      )}
    </article>
  );
}

const long = { weekday: "long", month: "short", day: "numeric" } as const;
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function Calendar({
  mode,
  selected,
  today,
  rows,
  navigate,
}: {
  mode: "Week" | "Month";
  selected: string;
  today: string;
  rows: CalendarRow[];
  navigate: (mode: EventMode, date: string) => void;
}) {
  const jump = useRef<string | null>(null);
  function showDate(next: "Month" | "Week", date: string) {
    if (next === mode && date === selected) {
      document
        .getElementById("day-" + date)
        ?.scrollIntoView({ block: "start" });
      return;
    }
    jump.current = date;
    navigate(next, date);
  }
  useEffect(() => {
    if (jump.current === selected) {
      document
        .getElementById("day-" + selected)
        ?.scrollIntoView({ block: "start" });
      jump.current = null;
    }
  }, [mode, selected]);
  const days = period(selected, mode);
  const groups = calendarGroups(rows, days);
  const month = mode === "Month";
  const heading = month
    ? label(selected, { month: "long", year: "numeric" })
    : label(days[0], {
        month: "short",
        day: "numeric",
        year:
          days[0].slice(0, 4) !== days[6].slice(0, 4) ? "numeric" : undefined,
      }) +
      " – " +
      label(days[6], { month: "short", day: "numeric", year: "numeric" });
  const agenda = month ? [selected] : days.filter((d) => groups.get(d)!.length);
  return (
    <section className={css.calendar} aria-label={mode + " calendar"}>
      <div className={css.nav}>
        <h2 aria-live="polite">{heading}</h2>
        <button type="button" onClick={() => navigate(mode, today)}>
          Today
        </button>
        {[-1, 1].map((n) => (
          <button
            type="button"
            key={n}
            aria-label={(n < 0 ? "Previous " : "Next ") + mode.toLowerCase()}
            onClick={() => navigate(mode, moveDate(selected, mode, n))}
          >
            {n < 0 ? "‹" : "›"}
          </button>
        ))}
      </div>
      {month ? (
        <div className={css.grid}>
          {weekdays.map((d) => (
            <div className={css.weekday} key={d}>
              {d}
            </div>
          ))}
          {days.map((d) => {
            const list = groups.get(d)!;
            return (
              <div
                key={d}
                className={css.cell}
                data-out={selected.slice(0, 7) !== d.slice(0, 7)}
                data-selected={selected === d}
              >
                <button
                  type="button"
                  aria-label={label(d, long) + ", " + list.length + " events"}
                  aria-pressed={selected === d}
                  onClick={() => showDate("Month", d)}
                >
                  <span
                    className={css.number}
                    aria-current={today === d ? "date" : undefined}
                  >
                    {Number(d.slice(-2))}
                  </span>
                  {!!list.length && (
                    <span className={css.count}>{list.length}</span>
                  )}
                </button>
                {list.slice(0, 3).map((r) => (
                  <Link
                    key={r.id}
                    prefetch={false}
                    title={r.time + " · " + r.title}
                    href={"/events/" + r.id}
                    className={css.chip}
                    data-tone={
                      r.ready
                        ? "ready"
                        : r.status === "Unreviewed"
                          ? "plain"
                          : "review"
                    }
                  >
                    {r.title}
                  </Link>
                ))}
                {list.length > 3 && (
                  <button
                    className={css.more}
                    type="button"
                    onClick={() => showDate("Week", d)}
                  >
                    +{list.length - 3} more
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className={css.strip}>
          {days.map((d, i) => (
            <button
              key={d}
              type="button"
              aria-label={
                label(d, long) + ", " + groups.get(d)!.length + " events"
              }
              aria-current={d === today ? "date" : undefined}
              aria-pressed={d === selected}
              disabled={!groups.get(d)!.length}
              onClick={() => showDate("Week", d)}
            >
              <span>{weekdays[i]}</span>
              <b>{Number(d.slice(-2))}</b>
              <span className={css.dot} data-events={!!groups.get(d)!.length} />
            </button>
          ))}
        </div>
      )}
      {!agenda.length && (
        <p className={css.empty}>No matching events this week.</p>
      )}
      {agenda.map((d) => (
        <section key={d} id={"day-" + d} className={css.day}>
          <div className={css.daytitle}>
            <h3>
              {today === d ? "Today · " : ""}
              {label(d, long)}
            </h3>
            {month && (
              <button
                type="button"
                className="st-link"
                onClick={() => showDate("Week", d)}
              >
                View week ›
              </button>
            )}
          </div>
          {groups.get(d)!.map((r) => (
            <Entry key={r.id} row={r} date={d} />
          ))}
          {!groups.get(d)!.length && (
            <p className={css.empty}>No matching events on this date.</p>
          )}
        </section>
      ))}
    </section>
  );
}
