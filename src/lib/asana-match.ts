import type { CalendarEventRow, AsanaData } from "@/db/schema";
import { eventDay } from "./event-rules";
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g)?.map(w => w.replace(/s$/, "")).filter(w => w.length > 2 && !["the", "for", "setup", "set", "event", "facility", "facilitie", "mission", "edinburg"].includes(w)) ?? []);
const campus = (s: string) => s.match(/\b(mission|edinburg)\b/i)?.[0].toLowerCase();

export function suggest(task: AsanaData, events: CalendarEventRow[], zone: string) {
  const site = campus(task.title + " " + task.notes);
  const names = words(task.title);
  const candidates = events.flatMap(e => {
    const place = campus(e.title + " " + e.location);
    if (site && place && site !== place) return [];
    const same = task.due && task.due === eventDay(e.startsAt, zone);
    const overlap = [...words(e.title)].filter(w => names.has(w)).length;
    if (!overlap || (!same && overlap < 2)) return [];
    return [{ event: e, score: (same ? 10 : 0) + Math.min(5, overlap) + (site && place ? 2 : 0), strong: !!same && overlap >= 2 }];
  }).sort((a, b) => b.score - a.score);
  if (!candidates.length || candidates[0].score === candidates[1]?.score) return null;
  return candidates[0];
}
