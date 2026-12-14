// The setup walk's checklist: plain definitions shared by the server and the
// screen. Nothing here touches the database.

import v20261214 from "@/checklists/2026-12-14.json";

export type ComplianceRule = { name: string; frequencyDays: number; basis?: string; rule?: string; who?: string; optional?: boolean };
export type ChecklistItem = {
  id: string;
  label: string;
  asset?: boolean;
  repeatable?: boolean;
  capture?: string[];
  checks?: string[];
  compliance?: ComplianceRule[];
  appliesIf?: string;
};
export type ChecklistSection = { id: string; title: string; items: ChecklistItem[] };
export type Checklist = { version: string; enums: { siteFeatures: string[] }; sections: ChecklistSection[] };

// Every version stays here, so a walk done with an older checklist still reads the same.
const VERSIONS: Record<string, Checklist> = { "2026-12-14": v20261214 as Checklist };
export const CURRENT_VERSION = "2026-12-14";

export function checklist(version?: string | null): Checklist {
  return VERSIONS[version ?? ""] ?? VERSIONS[CURRENT_VERSION];
}

export const FEATURE_LABEL: Record<string, string> = {
  kitchen_type1_hood: "Kitchen hood over grease cooking (Type I)",
  kitchen_type2_hood: "Kitchen hood for heat and steam only (Type II)",
  grease_trap: "Grease trap",
  sprinklers: "Fire sprinklers",
  fire_alarm: "Fire alarm system",
  elevator: "Elevator or escalator",
  boiler: "Boiler",
  generator: "Generator",
  irrigation: "Irrigation system",
  walk_in_cooler: "Walk-in cooler or freezer",
  roof_access: "Roof I can get onto",
  solar: "Solar panels",
  overhead_doors: "Overhead or roll-up doors",
};
export const featureLabel = (f: string) => FEATURE_LABEL[f] ?? f.replace(/_/g, " ");

export function cleanFeatures(list: Checklist, picked: string[]): string[] {
  return list.enums.siteFeatures.filter((f) => picked.includes(f));
}

/** "1. Site and exterior" → "Site and exterior". */
export const sectionName = (s: ChecklistSection) => s.title.replace(/^\d+\.\s*/, "");

/** "HVAC unit (repeat per unit)" → "HVAC unit". */
export const itemName = (i: ChecklistItem) => i.label.replace(/\s*\(repeat per [^)]*\)/, "");

/** The questions that apply to a building with these features. */
export function itemsFor(section: ChecklistSection, features: string[]): ChecklistItem[] {
  return section.items.filter((i) => !i.appliesIf || features.includes(i.appliesIf));
}

/** The sections to walk: not skipped, and with at least one question left. */
export function sectionsFor(list: Checklist, features: string[], skipped: string[]): ChecklistSection[] {
  return list.sections.filter((s) => !skipped.includes(s.id) && itemsFor(s, features).length > 0);
}

export function findItem(list: Checklist, itemId: string): { section: ChecklistSection; item: ChecklistItem } | null {
  for (const section of list.sections) {
    const item = section.items.find((i) => i.id === itemId);
    if (item) return { section, item };
  }
  return null;
}

// ---- the details written down for a unit ----

export type FieldKind = "text" | "date" | "number" | "yesno" | "photo";

const YESNO = new Set(["rainSensor", "tankless", "certificatePosted", "manifestOnFile"]);
const NUMBER = new Set(["buildYear", "approxAgeYears", "zoneCount", "filterCount", "gallons", "sizeGallons", "amps", "kw", "tonnage", "btuInput"]);
// details that are a picture, taken with the camera button on the unit
const PHOTO = new Set(["nameplatePhoto", "panelPhoto", "directoryPhoto", "zoneMap"]);

export function fieldKind(key: string): FieldKind {
  if (PHOTO.has(key)) return "photo";
  if (YESNO.has(key)) return "yesno";
  if (NUMBER.has(key)) return "number";
  if (/(Date|Expires)$/.test(key)) return "date";
  return "text";
}

const FIELD_LABEL: Record<string, string> = {
  buildYear: "Year built",
  approxAgeYears: "Age in years (roughly)",
  kw: "Size (kW)",
  amps: "Amps",
  btuInput: "BTU input",
  sizeGallons: "Size (gallons)",
  thermostatId: "Thermostat",
  tdlrBuildingNumber: "TDLR building number",
  txBoilerNumber: "Texas boiler number",
  filterSize: "Filter size",
  filterCount: "How many filters",
  zoneCount: "How many zones",
  hauler: "Who pumps it",
  owner: "Who owns it",
  protects: "What it protects",
  type: "Type",
  size: "Size",
  nameplatePhoto: "Nameplate photo",
  panelPhoto: "Panel photo",
  directoryPhoto: "Directory photo",
  zoneMap: "Zone map photo",
};

/** "lastPumpDate" → "Last pump date". */
export function fieldLabel(key: string): string {
  if (FIELD_LABEL[key]) return FIELD_LABEL[key];
  const words = key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The details to type in for an item (pictures are taken with the camera button). */
export const captureFields = (item: ChecklistItem) => (item.capture ?? []).filter((k) => fieldKind(k) !== "photo");

/** A detail that names who services the unit. It is kept as the unit's vendor. */
export const VENDOR_FIELDS = new Set(["vendor", "installer", "hauler", "monitoringCompany"]);

// ---- answers ----

export const RESULTS = ["pass", "fail", "na", "later"] as const;
export type Result = (typeof RESULTS)[number];

export type Answer = {
  id: string;
  sectionId: string;
  itemId: string;
  seq: number;
  name: string | null;
  result: Result | null;
  failedChecks: string[];
  capture: Record<string, string>;
  lastDone: Record<string, string>;
  later: string[];
  note: string | null;
  priority: string | null;
  photos: string[];
};

export const lastKey = (rule: string) => `last:${rule}`;

/** Has this question been dealt with? A repeated item needs one unit, or "none here". */
export function itemDone(item: ChecklistItem, answers: Answer[]): boolean {
  const mine = answers.filter((a) => a.itemId === item.id);
  if (item.repeatable) return mine.some((a) => a.seq > 0 || a.result === "na");
  return mine.some((a) => a.result !== null);
}

export function sectionProgress(section: ChecklistSection, features: string[], answers: Answer[]): { done: number; total: number } {
  const items = itemsFor(section, features);
  return { done: items.filter((i) => itemDone(i, answers)).length, total: items.length };
}

export type LooseEnd = {
  answerId: string;
  sectionId: string;
  itemId: string;
  /** "result" for a whole question, else a detail's key, "last:<inspection>" */
  key: string;
  /** what the thing is: "HVAC unit: RTU-3" */
  subject: string;
  /** what is missing: "Serial", "Filter change: when it was last done" */
  missing: string;
  kind: FieldKind | "result";
};

/** Everything marked "find out later" on a walk, in checklist order. */
export function looseEnds(list: Checklist, features: string[], skipped: string[], answers: Answer[]): LooseEnd[] {
  const out: LooseEnd[] = [];
  for (const section of sectionsFor(list, features, skipped)) {
    for (const item of itemsFor(section, features)) {
      const mine = answers.filter((a) => a.itemId === item.id).sort((a, b) => a.seq - b.seq);
      for (const a of mine) {
        const subject = a.seq > 0 ? `${itemName(item)}: ${a.name || `#${a.seq}`}` : itemName(item);
        const base = { answerId: a.id, sectionId: section.id, itemId: item.id, subject };
        if (a.result === "later") out.push({ ...base, key: "result", missing: "Not checked yet", kind: "result" });
        for (const key of a.later) {
          if (key.startsWith("last:")) {
            const rule = key.slice(5);
            if (item.compliance?.some((c) => c.name === rule))
              out.push({ ...base, key, missing: `${rule}: when it was last done`, kind: "date" });
          } else if (captureFields(item).includes(key)) {
            out.push({ ...base, key, missing: fieldLabel(key), kind: fieldKind(key) });
          }
        }
      }
    }
  }
  return out;
}

// ---- due dates ----

export type DueStatus = "unknown" | "overdue" | "soon" | "ok";

/** When an inspection is next due, from when it was last done. Unknown or never done = due today. */
export function nextDue(lastDone: string | null | undefined, frequencyDays: number, today: string): string {
  if (!lastDone || !/^\d{4}-\d{2}-\d{2}$/.test(lastDone)) return today;
  const [y, m, d] = lastDone.split("-").map(Number);
  const x = new Date(Date.UTC(y, m - 1, d));
  x.setUTCDate(x.getUTCDate() + frequencyDays);
  return x.toISOString().slice(0, 10);
}

export function dueStatus(lastDone: string | null | undefined, frequencyDays: number, today: string): DueStatus {
  if (!lastDone || !/^\d{4}-\d{2}-\d{2}$/.test(lastDone)) return "unknown";
  const due = nextDue(lastDone, frequencyDays, today);
  if (due < today) return "overdue";
  const [y, m, d] = today.split("-").map(Number);
  const soon = new Date(Date.UTC(y, m - 1, d + 30)).toISOString().slice(0, 10);
  return due <= soon ? "soon" : "ok";
}
