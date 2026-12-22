import { z } from "zod";
import { PRIORITIES } from "./constants";
import { addDays } from "./dates";

export const walkReading = z.object({
  title: z.string(),
  note: z.string(),
  priority: z.enum(PRIORITIES),
  assignee: z.string().nullable(),
  room: z.string().nullable(),
  category: z.string().nullable(),
  deadline: z.string().nullable(),
  dueDate: z.string().nullable(),
});

type Reading = z.infer<typeof walkReading>;
type Choice = { id: string; name: string };
type Context = {
  note: string;
  userId: string;
  locationId: string | null;
  team: Choice[];
  locations: Choice[];
  trades: string[];
  today: string;
};

function words(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function unique(list: Choice[], matches: (item: Choice) => boolean) {
  const candidates = list.filter(matches);
  return candidates.length === 1 ? candidates[0].id : null;
}

const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

// Resolve common spoken deadlines against the site's calendar. For example,
// "before Sunday" means Saturday, while "by Sunday" includes Sunday.
function dueDate(when: string, proposed: string | null, today: string) {
  const weekday = /^(?:(?:by|on|before|this) )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/.exec(when);
  if (weekday) {
    const day = new Date(today + "T00:00:00Z").getUTCDay();
    const offset = (weekdays.indexOf(weekday[1]) - day + 7) % 7 - Number(when.startsWith("before "));
    return offset >= 0 ? addDays(today, offset) : null;
  }
  if (/^(?:by )?(?:today|tonight)$/.test(when)) return today;
  if (/^(?:by )?tomorrow$/.test(when)) return addDays(today, 1);
  if (when === "before tomorrow") return today;
  return proposed && z.iso.date().safeParse(proposed).success && proposed >= today ? proposed : null;
}

// Never send the staff directory, floor plans or database IDs to the model.
// Resolve only exact phrases present in the original note against the server's
// active roster and permitted building/room records. Printed names in a photo
// cannot assign work, override a room or set a deadline.
export function resolveWalkDraft(reading: Reading, input: Context) {
  const title = reading.title.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!title || (input.locationId && !input.locations.some(l => l.id === input.locationId))) return null;
  const flags: string[] = [];
  const source = " " + words(input.note) + " ";
  const quoted = (text: string | null) => {
    const key = words(text ?? "");
    return key && source.includes(" " + key + " ") ? key : "";
  };
  const name = quoted(reading.assignee);
  const assignedToId = !name ? null : unique(input.team, user => {
    if (name === "me" || name === "myself") return user.id === input.userId;
    const full = words(user.name);
    return full === name || full.split(" ")[0] === name;
  });
  if (reading.assignee && !assignedToId) flags.push("Check the assignee. No single active teammate matched.");

  const room = quoted(reading.room);
  const roomId = room ? unique(input.locations, place => words(place.name) === room) : null;
  if (reading.room && (!roomId || (input.locationId && roomId !== input.locationId))) {
    flags.push(input.locationId ? "Check the room. Your selection was kept." : "Choose the room. The note was unclear.");
  }
  const deadline = quoted(reading.deadline);
  const due = deadline ? dueDate(deadline, reading.dueDate, input.today) : null;
  if ((reading.dueDate || reading.deadline) && !due) flags.push("Check the deadline before creating the order.");
  const category = input.trades.find(t => t.toLowerCase() === reading.category?.trim().toLowerCase() && t.length <= 60) ?? null;
  const draft = {
    title,
    note: (reading.note.trim() || input.note || title).slice(0, 2000),
    priority: reading.priority,
    locationId: input.locationId ?? roomId,
    assignedToId,
    category,
    dueDate: due,
  };
  return { draft, flags };
}

export type WalkDraft = NonNullable<ReturnType<typeof resolveWalkDraft>>["draft"];
