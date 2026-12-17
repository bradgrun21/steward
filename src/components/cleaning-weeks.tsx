import Link from "next/link";
import type { Organization } from "@/db/schema";
import { DAYS_AHEAD, mondayOf, nextMonday, rangeCounts } from "@/lib/cleaning";
import { addDays, todayIn } from "@/lib/dates";

const HEAD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHORT = 5;

/** A small calendar: weekdays across, one row per week. Each day shows its room count; a click opens that week to review. */
export async function CleaningWeeks({ org, activeWeek, activeDay, all, moreHref }: { org: Pick<Organization, "id" | "timezone">; activeWeek?: string; activeDay?: string; all: boolean; moreHref: string }) {
  const today = todayIn(org.timezone);
  const first = mondayOf(today);
  const next = nextMonday(today);
  const lastDay = addDays(today, DAYS_AHEAD);
  const total = Math.floor((new Date(mondayOf(lastDay)).getTime() - new Date(first).getTime()) / 604800000) + 1;
  // always include the week being looked at
  const activeRow = activeWeek ? Math.round((new Date(activeWeek).getTime() - new Date(first).getTime()) / 604800000) : 0;
  const rows = all || activeRow >= SHORT ? total : Math.min(SHORT, total);
  const counts = await rangeCounts(org, first, rows * 7);
  const href = (monday: string, day: string) => `${monday < next ? "/cleaning/review?week=this" : monday === next ? "/cleaning/review" : `/cleaning/review?from=${monday}`}#d-${day}`;
  return (
    <div className="no-print mb-4 overflow-hidden rounded-xl border border-slate-200 bg-white" data-weeks>
      <table className="w-full table-fixed border-collapse text-center text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
            {HEAD.map((h) => (<th key={h} scope="col" className="px-1 py-1.5">{h}</th>))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, w) => {
            const monday = addDays(first, w * 7);
            const on = monday === activeWeek;
            return (
              <tr key={monday} data-week={monday} className={`border-b border-slate-100 last:border-0 ${on ? "bg-brand-soft" : ""}`}>
                {counts.slice(w * 7, w * 7 + 7).map((c) => {
                  const [, m, d] = c.day.split("-").map(Number);
                  const label = `${d === 1 || c.day === first || c.day === today ? `${MONTHS[m - 1]} ` : ""}${d}`;
                  const out = c.day < today || c.day > lastDay;
                  const inner = (
                    <>
                      <span className={`block text-xs ${c.day === today ? "font-bold text-brand-dark" : "text-slate-500"}`}>{c.day === today ? `Today ${d}` : label}</span>
                      <span className={`block font-semibold leading-tight ${out ? "text-slate-300" : c.rooms ? "text-slate-900" : "text-slate-400"}`}>{out ? "·" : c.rooms || "–"}</span>
                      <span className="block h-4 text-[11px] leading-4">
                        {!out && c.approved ? <span className="text-emerald-700" title="Approved">✓<span className="sr-only"> approved</span></span> : !out && c.toCheck ? <span className="text-amber-700" title={`${c.toCheck} event${c.toCheck === 1 ? "" : "s"} with no room found`}>{c.toCheck} ?</span> : null}
                      </span>
                    </>
                  );
                  return (
                    <td key={c.day} data-cell={c.day} className={`p-0 ${c.day === activeDay ? "ring-2 ring-inset ring-brand" : ""}`}>
                      {out ? <div className="px-1 py-1.5">{inner}</div> : <Link href={href(monday, c.day)} aria-label={`${c.day}: ${c.rooms} room${c.rooms === 1 ? "" : "s"}${c.approved ? ", approved" : ""}. Open this week`} className="block px-1 py-1.5 hover:bg-slate-100">{inner}</Link>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-500">
        <span>Rooms to clean each day. ✓ approved · ? events with no room found. Click a day to open its week.</span>
        {rows < total ? <Link href={moreHref} data-more-weeks className="font-semibold text-brand hover:underline">Show all {total} weeks</Link> : null}
      </p>
    </div>
  );
}
