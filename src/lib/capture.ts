// Quick capture: the few things added from a phone photo that aren't ordinary
// equipment. Each kind lives where it belongs (`home`): extinguishers and
// shutoffs are assets, an inspection sticker becomes a recurring task, and
// paint, lamps and roof access are notes on a room or building. Each has its
// own few questions. Kept free of database code so it can be tested.

export type CaptureField = { key: string; label: string; hint?: string; long?: boolean; date?: boolean; options?: readonly string[] };

export type CaptureKind = {
  id: string;
  /** where one of these is kept */
  home: "asset" | "task" | "location";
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
  fields: readonly CaptureField[];
};

export const CAPTURE_KINDS: readonly CaptureKind[] = [
  {
    id: "extinguisher",
    home: "asset",
    name: "Fire extinguisher",
    plural: "Fire extinguishers",
    titleLabel: "Name",
    titleHint: "e.g. Extinguisher: kitchen, by the back door",
    photoHint: "the inspection tag",
    reads: true,
    pin: true,
    fields: [
      { key: "lastInspected", label: "Tag last punched", date: true, hint: "The month and year punched on the service tag." },
      { key: "type", label: "Type", hint: "e.g. ABC dry chemical, CO2, K class" },
      { key: "size", label: "Size", hint: "e.g. 5 lb" },
      { key: "tagNumber", label: "Tag or serial number" },
      { key: "servicedBy", label: "Service company", hint: "The company named on the tag." },
      { key: "companyPhone", label: "Company phone" },
      { key: "technician", label: "Technician", hint: "Who signed or initialled the tag." },
      { key: "license", label: "License or certificate number", hint: "The company's or technician's, as printed on the tag." },
    ],
  },
  {
    id: "inspection",
    home: "task",
    name: "Inspection sticker or certificate",
    plural: "Inspections and certificates",
    titleLabel: "Task",
    titleHint: "e.g. Elevator inspection, Backflow test, Hood cleaning",
    photoHint: "the sticker or certificate",
    reads: true,
    dated: { last: "Inspected or issued", due: "Expires or next due", months: 12 },
    pin: false,
    fields: [
      { key: "what", label: "What was inspected", options: ["Elevator", "Boiler", "Backflow preventer", "Fire alarm", "Sprinkler system", "Kitchen hood", "Fire suppression", "Emergency lighting", "Generator", "Other"] },
      { key: "issuedBy", label: "Inspected or issued by", hint: "The company or agency named on it." },
      { key: "companyPhone", label: "Their phone" },
      { key: "inspector", label: "Inspector", hint: "The person who signed it." },
      { key: "license", label: "Inspector or company license number" },
      { key: "number", label: "Certificate or permit number" },
      { key: "result", label: "Result", hint: "e.g. Passed, Passed with notes" },
    ],
  },
  {
    id: "paint",
    home: "location",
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
    home: "location",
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
    home: "asset",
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
    home: "location",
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

export function captureKind(id: string | null | undefined): CaptureKind | null {
  return CAPTURE_KINDS.find((k) => k.id === id) ?? null;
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
export function cleanDetails(kind: CaptureKind, raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of kind.fields) {
    const v = String(raw[f.key] ?? "").trim().slice(0, f.long ? 1500 : 200);
    if (f.date && !/^\d{4}-\d{2}-\d{2}$/.test(v)) continue;
    if (v) out[f.key] = v;
  }
  return out;
}

/** A line or two that sums an entry up in a list. */
export function summary(kind: CaptureKind, details: Record<string, string>): string {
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
export function pinCode(kind: CaptureKind, details: Record<string, string>): string {
  if (kind.id === "extinguisher") return "FE";
  if (kind.id === "roof") return "RA";
  return { Water: "W", Gas: "G", Irrigation: "W", Sprinkler: "SP", Electric: "E" }[details.controls ?? ""] ?? "V";
}

/** The trade an extinguisher or shutoff is filed under as an asset. */
export function assetCategory(kind: CaptureKind, details: Record<string, string>): string {
  if (kind.id === "extinguisher") return "Fire & life safety";
  return { Water: "Plumbing", Gas: "Plumbing", Irrigation: "Grounds", Sprinkler: "Fire & life safety", Electric: "Electrical" }[details.controls ?? ""] ?? "Plumbing";
}

/** What an inspection sticker says, as lines for the recurring task's instructions. */
export function stickerLines(details: Record<string, string>, lastDate: string, formatDate: (d: string) => string): string {
  return [
    lastDate ? `Last inspected ${formatDate(lastDate)}${details.issuedBy ? ` by ${details.issuedBy}` : ""}.` : details.issuedBy ? `Inspected by ${details.issuedBy}.` : null,
    details.inspector ? `Inspector: ${details.inspector}${details.license ? `, license ${details.license}` : ""}.` : details.license ? `License number: ${details.license}.` : null,
    details.companyPhone ? `Phone: ${details.companyPhone}.` : null,
    details.number ? `Certificate or permit number: ${details.number}.` : null,
    details.result ? `Result: ${details.result}.` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The vendor a company name on a tag most likely is: one name contains the other. */
export function vendorNamed<V extends { name: string }>(company: string | null | undefined, vendors: V[]): V | null {
  const c = plain(company ?? "");
  if (c.length < 4) return null;
  return vendors.find((v) => plain(v.name).length >= 4 && (c.includes(plain(v.name)) || plain(v.name).includes(c))) ?? null;
}
