// Which nightly copies to keep: every day for two weeks, then the first copy
// of each month for a year. Enough to go back to before a mistake was made
// without the disk filling up.

export const KEEP_DAYS = 14;
export const KEEP_MONTHS = 12;

export function keepDates(dates: string[], today: string): Set<string> {
  const keep = new Set<string>();
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const sorted = [...dates].sort();
  const firstOfMonth = new Map<string, string>();
  for (const d of sorted) if (!firstOfMonth.has(d.slice(0, 7))) firstOfMonth.set(d.slice(0, 7), d);
  for (const d of sorted) {
    const age = Math.round((day(today) - day(d)) / 86_400_000);
    if (age < KEEP_DAYS) keep.add(d);
    else if (firstOfMonth.get(d.slice(0, 7)) === d && age <= KEEP_MONTHS * 31) keep.add(d);
  }
  return keep;
}
