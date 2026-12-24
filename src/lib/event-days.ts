import { addDays } from "./dates";

type Span = { day: string; end: string; allDay: boolean };

// The overview has already converted the exclusive end into the last local day.
export function directoryDays(event: Span, today: string, view: string, selected: string) {
  const { day, end, allDay } = event;
  if (view === "Hidden") return [day];
  if (selected) return day <= selected && selected <= end ? [allDay ? selected : day] : [];
  const past = view === "Past";
  const through = view === "7 days" ? addDays(today, 6) : end;
  if (!allDay || day === end) {
    return (past ? end < today : end >= today && day <= through) ? [day] : [];
  }

  const first = !past && day < today ? today : day;
  const last = past && end >= today ? addDays(today, -1) : end < through ? end : through;
  const days: string[] = [];
  for (let date = first; date <= last; date = addDays(date, 1)) days.push(date);
  return days;
}
