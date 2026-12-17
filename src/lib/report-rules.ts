import { addInterval, formatDate, isValidDate } from "./dates";

// What to make of an inspection report once it has been read. The reading
// (by AI) only copies what the paper says; the arithmetic and the wording
// here are plain code, so a date is never invented.

export type ReportReading = {
  readable: boolean;
  inspectionDate: string | null;
  nextDueDate: string | null;
  result: "pass" | "pass_with_issues" | "fail" | "unknown";
  issues: string[];
  unsure: string[];
};

export type ReportNote = {
  /** one line for the work order's history, always written */
  event: string;
  /** a note for a person to answer, only when there is something to decide or fix */
  note: { title: string; detail: string; nextDueDate: string | null } | null;
};

const RESULT = { pass: "passed", pass_with_issues: "passed with problems noted", fail: "did not pass", unknown: "result not stated" } as const;

type Task = { title: string; nextDueDate: string; intervalValue: number; intervalUnit: "day" | "week" | "month" | "year" };

export function reportNote(r: ReportReading, task: Task, today: string): ReportNote | null {
  if (!r.readable) return null;
  const date = r.inspectionDate && isValidDate(r.inspectionDate) && r.inspectionDate <= today ? r.inspectionDate : null;
  const printed = r.nextDueDate && isValidDate(r.nextDueDate) && (!date || r.nextDueDate > date) ? r.nextDueDate : null;
  // the paper's own next date wins; otherwise count on from the day it was done
  const proposed = printed ?? (date ? addInterval(date, task.intervalValue, task.intervalUnit) : null);
  const issues = r.issues.map((i) => i.trim()).filter(Boolean).slice(0, 8);
  const event = `Steward read the report: ${RESULT[r.result]}${date ? `, dated ${formatDate(date)}` : ""}${issues.length ? `. ${issues.length} problem${issues.length === 1 ? "" : "s"} noted` : ""}.`;
  const moveDate = proposed && proposed !== task.nextDueDate && proposed >= today ? proposed : null;
  const bad = r.result === "fail" || issues.length > 0;
  if (!moveDate && !bad && !r.unsure.length) return { event, note: null };
  const detail = [
    issues.length ? `Problems the report lists: ${issues.join("; ")}.` : null,
    moveDate
      ? `${printed ? "The report says the next one is due" : `Counting on from ${formatDate(date!)}, the next one would be due`} ${formatDate(moveDate)}. The schedule says ${formatDate(task.nextDueDate)}.`
      : null,
    r.unsure.length ? `Check: ${r.unsure.slice(0, 4).join("; ")}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const title = `${task.title}: ${RESULT[r.result]}${date ? ` on ${formatDate(date)}` : ""}`;
  return { event, note: { title, detail, nextDueDate: moveDate } };
}
