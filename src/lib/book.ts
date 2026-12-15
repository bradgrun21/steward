// The building book: things worth knowing about a place that aren't equipment.
// Each kind has its own few questions; the rest (photos, where it is, notes)
// is the same for all of them. Kept free of database code so it can be tested.

export type BookField = { key: string; label: string; hint?: string; long?: boolean; options?: readonly string[] };

export type BookKind = {
  id: string;
  name: string;
  plural: string;
  /** what the "title" box is asking for */
  titleLabel: string;
  titleHint: string;
  /** what to point the camera at */
  photoHint: string;
  /** the photo is a label that can be read automatically */
  reads: boolean;
  /** has a date it was last done and a date it's next due */
  dated?: { last: string; due: string; months: number };
  /** worth marking on the shutoffs and safety map */
  pin: boolean;
  fields: readonly BookField[];
};

export const BOOK_KINDS: readonly BookKind[] = [
  {
    id: "extinguisher",
    name: "Fire extinguisher",
    plural: "Fire extinguishers",
    titleLabel: "Which one",
    titleHint: "e.g. Kitchen, by the back door",
    photoHint: "the inspection tag",
    reads: true,
    dated: { last: "Last inspected", due: "Next inspection due", months: 12 },
    pin: true,
    fields: [
      { key: "type", label: "Type", hint: "e.g. ABC dry chemical, CO2, K class" },
      { key: "size", label: "Size", hint: "e.g. 5 lb" },
      { key: "tagNumber", label: "Tag or serial number" },
      { key: "servicedBy", label: "Serviced by" },
    ],
  },
  {
    id: "inspection",
    name: "Inspection sticker or certificate",
    plural: "Inspections and certificates",
    titleLabel: "What it's for",
    titleHint: "e.g. Elevator certificate, Backflow test, Hood cleaning sticker",
    photoHint: "the sticker or certificate",
    reads: true,
    dated: { last: "Inspected or issued", due: "Expires or next due", months: 12 },
    pin: false,
    fields: [
      { key: "what", label: "What was inspected", options: ["Elevator", "Boiler", "Backflow preventer", "Fire alarm", "Sprinkler system", "Kitchen hood", "Fire suppression", "Emergency lighting", "Generator", "Other"] },
      { key: "issuedBy", label: "Inspected or issued by" },
      { key: "number", label: "Certificate or permit number" },
      { key: "result", label: "Result", hint: "e.g. Passed, Passed with notes" },
    ],
  },
  {
    id: "paint",
    name: "Paint or finish",
    plural: "Paint and finishes",
    titleLabel: "What it's on",
    titleHint: "e.g. Lobby walls, Sanctuary trim, Nursery floor",
    photoHint: "the label on the can",
    reads: true,
    pin: false,
    fields: [
      { key: "surface", label: "Surface", options: ["Walls", "Trim", "Ceiling", "Doors", "Floor", "Exterior", "Cabinets", "Other"] },
      { key: "brand", label: "Brand" },
      { key: "colorName", label: "Colour name" },
      { key: "colorCode", label: "Colour code or formula" },
      { key: "sheen", label: "Sheen", hint: "e.g. Flat, Eggshell, Satin, Semi-gloss" },
      { key: "product", label: "Product line", hint: "e.g. the name of the paint, or the stain or sealer" },
      { key: "boughtAt", label: "Bought at" },
    ],
  },
  {
    id: "lamp",
    name: "Lamp or ballast",
    plural: "Lamps and ballasts",
    titleLabel: "Which lights",
    titleHint: "e.g. Fellowship Hall ceiling troffers, Stage cans",
    photoHint: "the print on the lamp, or the ballast label",
    reads: true,
    pin: false,
    fields: [
      { key: "lampType", label: "Lamp type", hint: "e.g. 4 ft T8 LED tube, PAR38, A19" },
      { key: "wattage", label: "Wattage" },
      { key: "colorTemp", label: "Colour temperature", hint: "e.g. 4000K" },
      { key: "base", label: "Base", hint: "e.g. G13 bi-pin, E26" },
      { key: "ballast", label: "Ballast or driver", hint: "Maker and model, or “none (direct wire)”" },
      { key: "partNumber", label: "Part number to reorder" },
      { key: "quantity", label: "How many in the room" },
    ],
  },
  {
    id: "shutoff",
    name: "Shutoff valve",
    plural: "Shutoff valves",
    titleLabel: "Name",
    titleHint: "e.g. Main water shutoff, Kitchen gas valve",
    photoHint: "the valve, from far enough back to show where it is",
    reads: false,
    pin: true,
    fields: [
      { key: "controls", label: "What it controls", options: ["Water", "Gas", "Irrigation", "Sprinkler", "Electric", "Other"] },
      { key: "shutsOff", label: "What it shuts off", hint: "e.g. The whole building, Kitchen only, North restrooms" },
      { key: "howToFind", label: "How to find it", long: true, hint: "Enough that someone who has never been here could walk to it." },
      { key: "tool", label: "Tool or key needed", hint: "e.g. Meter key, quarter-turn by hand. No door or alarm codes." },
    ],
  },
  {
    id: "roof",
    name: "Roof access",
    plural: "Roof access",
    titleLabel: "Name",
    titleHint: "e.g. North stair roof hatch, East wall ladder",
    photoHint: "the hatch, ladder or door",
    reads: false,
    pin: true,
    fields: [
      { key: "howToGetThere", label: "How to get up there", long: true, hint: "Enough that a new vendor could find it." },
      { key: "keyOrTool", label: "Key or ladder needed", hint: "Which key and who holds it, or what ladder. No door or alarm codes." },
      { key: "whatsUpThere", label: "What's up there", hint: "e.g. Rooftop units 1 to 4, exhaust fans" },
      { key: "watchOut", label: "Watch out for", hint: "e.g. No walkway pads, skylights, soft spots" },
    ],
  },
];

export function bookKind(id: string | null | undefined): BookKind | null {
  return BOOK_KINDS.find((k) => k.id === id) ?? null;
}

/** The date a number of months after another, as YYYY-MM-DD. The 31st rolls back to the month's last day. */
export function monthsAfter(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export type DueState = "overdue" | "soon" | "ok" | null;

/** Whether something with a due date needs attention: overdue, due within 30 days, or fine. */
export function dueState(due: string | null | undefined, today: string): DueState {
  if (!due) return null;
  if (due < today) return "overdue";
  return due <= monthsAfter(today, 1) ? "soon" : "ok";
}

/** Keeps only the answers this kind asks for, trimmed, with empty ones dropped. */
export function cleanDetails(kind: BookKind, raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of kind.fields) {
    const v = String(raw[f.key] ?? "").trim().slice(0, f.long ? 1500 : 200);
    if (v) out[f.key] = v;
  }
  return out;
}

/** A line or two that sums an entry up in a list. */
export function summary(kind: BookKind, details: Record<string, string>): string {
  const pick = (...keys: string[]) => keys.map((k) => details[k]).filter(Boolean);
  switch (kind.id) {
    case "extinguisher":
      return pick("type", "size").join(" · ");
    case "inspection":
      return pick("what", "issuedBy").join(" · ");
    case "paint":
      return pick("brand", "colorName", "colorCode", "sheen").join(" · ");
    case "lamp":
      return pick("lampType", "wattage", "colorTemp").join(" · ");
    case "shutoff":
      return pick("controls", "shutsOff").join(" · ");
    case "roof":
      return pick("whatsUpThere", "keyOrTool").join(" · ");
    default:
      return "";
  }
}

/** The letter shown on the safety map for an entry that is pinned. */
export function pinCode(kind: BookKind, details: Record<string, string>): string {
  if (kind.id === "extinguisher") return "FE";
  if (kind.id === "roof") return "RA";
  return { Water: "W", Gas: "G", Irrigation: "W", Sprinkler: "SP", Electric: "E" }[details.controls ?? ""] ?? "V";
}
