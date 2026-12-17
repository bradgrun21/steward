// The arithmetic behind the monthly report, kept free of the database so it
// can be checked on its own.

export type ReportJob = {
  id: string;
  number: number;
  title: string;
  status: string;
  source: string;
  category: string | null;
  building: string | null;
  vendor: string | null;
  recurring: boolean;
  required: boolean;
  /** local calendar days, "YYYY-MM-DD" */
  opened: string;
  closed: string | null;
  /** dollars billed, and the day the bill counts on */
  billed: number | null;
  billedOn: string | null;
};

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** "2026-11" → first day, and the first day of the month after. */
export function monthRange(month: string): { start: string; end: string } {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { start: `${month}-01`, end: `${next}-01` };
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

/** The month before the one `today` is in: the newest month that is complete. */
export const lastFullMonth = (today: string) => shiftMonth(today.slice(0, 7), -1);

export function monthName(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

function tally(rows: { key: string | null; amount: number }[], blank: string): { name: string; amount: number; count: number }[] {
  const m = new Map<string, { amount: number; count: number }>();
  for (const r of rows) {
    const k = r.key || blank;
    const have = m.get(k) ?? { amount: 0, count: 0 };
    m.set(k, { amount: have.amount + r.amount, count: have.count + 1 });
  }
  return [...m].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amount - a.amount || b.count - a.count || a.name.localeCompare(b.name));
}

export function summarize(jobs: ReportJob[], month: string) {
  const { start, end } = monthRange(month);
  const inMonth = (d: string | null) => !!d && d >= start && d < end;
  const real = jobs.filter((j) => j.status !== "cancelled");
  const opened = real.filter((j) => inMonth(j.opened));
  const completed = real.filter((j) => j.status === "done" && inMonth(j.closed));
  // still open when the month ended: opened before the end and not closed before it
  const carried = real.filter((j) => j.opened < end && !(j.status === "done" && j.closed && j.closed < end));
  const took = completed.map((j) => Math.max(0, days(j.opened, j.closed!)));
  const billed = real.filter((j) => j.billed !== null && inMonth(j.billedOn));
  const yearStart = `${month.slice(0, 4)}-01-01`;
  const yearToDate = real.filter((j) => j.billed !== null && j.billedOn && j.billedOn >= yearStart && j.billedOn < end).reduce((s, j) => s + j.billed!, 0);
  const prev = monthRange(shiftMonth(month, -1));
  const lastMonth = real.filter((j) => j.billed !== null && j.billedOn && j.billedOn >= prev.start && j.billedOn < prev.end).reduce((s, j) => s + j.billed!, 0);
  // each building side by side: what was finished, what is still open, and what it cost
  const NONE = "No location";
  const ytdJobs = real.filter((j) => j.billed !== null && j.billedOn && j.billedOn >= yearStart && j.billedOn < end);
  const names = [...new Set([...completed, ...carried, ...ytdJobs].map((j) => j.building || NONE))];
  const at = (list: ReportJob[], name: string) => list.filter((j) => (j.building || NONE) === name);
  const byLocation = names
    .map((name) => ({
      name,
      finished: at(completed, name).length,
      open: at(carried, name).length,
      spend: at(billed, name).reduce((s, j) => s + j.billed!, 0),
      yearToDate: at(ytdJobs, name).reduce((s, j) => s + j.billed!, 0),
    }))
    .sort((a, b) => (a.name === NONE ? 1 : b.name === NONE ? -1 : b.yearToDate - a.yearToDate || a.name.localeCompare(b.name)));
  return {
    byLocation,
    opened: opened.length,
    completed: completed.length,
    carried: carried.length,
    /** the oldest of what's still open, for a "longest waiting" line */
    oldest: [...carried].sort((a, b) => a.opened.localeCompare(b.opened)).slice(0, 5),
    avgDays: took.length ? Math.round((took.reduce((s, n) => s + n, 0) / took.length) * 10) / 10 : null,
    sameDay: took.filter((n) => n <= 1).length,
    requests: tally(opened.filter((j) => !j.recurring).map((j) => ({ key: j.source, amount: 0 })), "staff"),
    visits: completed.filter((j) => j.recurring).length,
    inspections: completed.filter((j) => j.required).length,
    spend: billed.reduce((s, j) => s + j.billed!, 0),
    bills: billed.length,
    lastMonth,
    yearToDate,
    byTrade: tally(billed.map((j) => ({ key: j.category, amount: j.billed! })), "Not sorted"),
    byBuilding: tally(billed.map((j) => ({ key: j.building, amount: j.billed! })), "No location"),
    byVendor: tally(billed.map((j) => ({ key: j.vendor, amount: j.billed! })), "No vendor"),
    done: completed.sort((a, b) => (b.billed ?? 0) - (a.billed ?? 0) || a.closed!.localeCompare(b.closed!)),
  };
}

export type Summary = ReturnType<typeof summarize>;
