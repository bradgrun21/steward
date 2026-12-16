// Kept apart from the sending code so forms in the browser can use it.

export const REMINDER_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "No reminder" },
  { value: "0", label: "The morning of the visit" },
  { value: "1", label: "1 day before" },
  { value: "2", label: "2 days before" },
  { value: "3", label: "3 days before" },
  { value: "7", label: "A week before" },
];

export function parseReminder(v: string): number | null {
  return REMINDER_OPTIONS.some((o) => o.value === v) && v !== "" ? Number(v) : null;
}
