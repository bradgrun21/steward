// Turns a setup walk into the things the rest of Steward runs on: assets,
// recurring maintenance tasks, and findings. Pure planning only; nothing here
// touches the database.

import {
  captureFields,
  fieldKind,
  fieldLabel,
  itemName,
  itemsFor,
  nextDue,
  sectionsFor,
  type Answer,
  type Checklist,
  type ChecklistItem,
} from "./checklist";

/** What a walk has already filed, so filing twice never makes doubles. */
export type Filed = { assets: Record<string, string>; tasks: Record<string, string>; findings: Record<string, string> };
export const NOTHING_FILED: Filed = { assets: {}, tasks: {}, findings: {} };

export type PlanAsset = {
  key: string; // the answer it came from
  name: string;
  category: string;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  installDate: string | null;
  warrantyExpires: string | null;
  notes: string | null;
  photo: string | null;
  filed: boolean;
};

export type PlanTask = {
  key: string; // "<item>|<inspection>"
  title: string;
  category: string;
  compliance: boolean;
  authority: string | null;
  instructions: string;
  intervalValue: number;
  intervalUnit: "day" | "month" | "year";
  nextDueDate: string;
  dateUnknown: boolean;
  optional: boolean;
  /** the single unit this is for, when there is only one */
  assetKey: string | null;
  units: number;
  filed: boolean;
};

export type PlanFinding = { key: string; note: string; photos: string[]; priority: string | null; filed: boolean };

export type FilePlan = { assets: PlanAsset[]; tasks: PlanTask[]; findings: PlanFinding[] };

const CATEGORY: Record<string, string> = {
  site: "Grounds",
  roof: "Roofing",
  hvac: "HVAC",
  plumbing: "Plumbing",
  electrical: "Electrical",
  life_safety: "Fire & life safety",
  kitchen: "Kitchen",
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 90 days → every 3 months, the way the Maintenance screen counts. */
export function interval(days: number): { intervalValue: number; intervalUnit: "day" | "month" | "year" } {
  const years = Math.round(days / 365.25);
  if (years >= 1 && Math.abs(days - years * 365.25) <= 2) return { intervalValue: years, intervalUnit: "year" };
  const months = Math.round(days / 30.4);
  if (months >= 1 && Math.abs(days - months * 30.4) <= 2) return { intervalValue: months, intervalUnit: "month" };
  return { intervalValue: days, intervalUnit: "day" };
}

/** The answers that stand for a real thing in the building. */
function real(item: ChecklistItem, answers: Answer[]): Answer[] {
  const mine = answers.filter((a) => a.itemId === item.id).sort((a, b) => a.seq - b.seq);
  if (item.repeatable) return mine.filter((a) => a.seq > 0);
  return mine.filter((a) => a.seq === 0 && a.result !== "na" && (a.result !== null || Object.keys(a.capture).length > 0));
}

function unitName(item: ChecklistItem, a: Answer): string {
  if (!item.repeatable) return itemName(item);
  if (a.name) return a.name.toLowerCase().includes(itemName(item).toLowerCase().split(" ")[0]) ? a.name : `${itemName(item)}: ${a.name}`;
  if (a.capture.location) return `${itemName(item)}: ${a.capture.location}`;
  return `${itemName(item)} ${a.seq}`;
}

function toAsset(item: ChecklistItem, sectionId: string, a: Answer, today: string, filed: Filed): PlanAsset {
  const c = a.capture;
  const year = /^\d{4}$/.test(c.buildYear ?? "")
    ? Number(c.buildYear)
    : /^\d{1,3}$/.test(c.approxAgeYears ?? "")
      ? Number(today.slice(0, 4)) - Number(c.approxAgeYears)
      : null;
  const used = new Set(["make", "systemMake", "model", "serial", "buildYear", "warrantyExpires"]);
  const rest = captureFields(item)
    .filter((k) => !used.has(k) && c[k])
    .map((k) => `${fieldLabel(k)}: ${fieldKind(k) === "yesno" ? (c[k] === "yes" ? "Yes" : "No") : c[k]}`);
  if (a.note) rest.push(a.note);
  return {
    key: a.id,
    name: unitName(item, a),
    category: CATEGORY[sectionId] ?? "Other",
    manufacturer: c.make || c.systemMake || null,
    model: c.model || null,
    serialNumber: c.serial || null,
    installDate: year ? `${year}-01-01` : null,
    warrantyExpires: DATE.test(c.warrantyExpires ?? "") ? c.warrantyExpires : null,
    notes: rest.length ? rest.join("\n") : null,
    photo: a.photos[0] ?? null,
    filed: Boolean(filed.assets[a.id]),
  };
}

export function filePlan(list: Checklist, features: string[], skipped: string[], answers: Answer[], filed: Filed, today: string): FilePlan {
  const plan: FilePlan = { assets: [], tasks: [], findings: [] };
  for (const section of sectionsFor(list, features, skipped)) {
    for (const item of itemsFor(section, features)) {
      const units = real(item, answers);
      if (item.asset) for (const a of units) plan.assets.push(toAsset(item, section.id, a, today, filed));

      for (const rule of units.length ? (item.compliance ?? []) : []) {
        const last = units.map((a) => a.lastDone[rule.name]);
        const dues = last.map((d) => nextDue(d, rule.frequencyDays, today));
        const short = rule.name.length > 60 ? rule.name.replace(/\s*\(.*\)$/, "") : rule.name;
        const lines = [
          rule.who ? `Who does it: ${rule.who}` : null,
          rule.rule ? `Rule: ${rule.rule}` : null,
          ...(units.length > 1 || item.repeatable
            ? units.map((a, i) => `${unitName(item, a)}: last done ${DATE.test(last[i] ?? "") ? last[i] : last[i] === "never" ? "never" : "unknown"}`)
            : [`Last done: ${DATE.test(last[0] ?? "") ? last[0] : last[0] === "never" ? "never" : "unknown"}`]),
          "Added from the setup walk.",
        ];
        const key = `${item.id}|${rule.name}`;
        plan.tasks.push({
          key,
          title: units.length === 1 ? `${short}: ${unitName(item, units[0])}` : `${short}: ${itemName(item)} ×${units.length}`,
          category: CATEGORY[section.id] ?? "Other",
          compliance: rule.basis === "code",
          authority: rule.basis === "code" ? (rule.rule ?? null) : null,
          instructions: lines.filter(Boolean).join("\n"),
          ...interval(rule.frequencyDays),
          nextDueDate: dues.sort()[0],
          dateUnknown: last.some((d) => !DATE.test(d ?? "") && d !== "never"),
          optional: Boolean(rule.optional),
          assetKey: item.asset && units.length === 1 ? units[0].id : null,
          units: units.length,
          filed: Boolean(filed.tasks[key]),
        });
      }

      for (const a of answers.filter((x) => x.itemId === item.id && x.result === "fail").sort((x, y) => x.seq - y.seq)) {
        const what = [a.failedChecks.join(", "), a.note].filter(Boolean).join(". ");
        plan.findings.push({
          key: a.id,
          note: `${a.seq > 0 ? unitName(item, a) : itemName(item)}${what ? `: ${what}` : ""}`,
          photos: a.photos,
          priority: a.priority,
          filed: Boolean(filed.findings[a.id]),
        });
      }
    }
  }
  return plan;
}
