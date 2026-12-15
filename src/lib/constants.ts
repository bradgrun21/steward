export const APP_NAME = "Steward";

export const STATUSES = ["open", "in_progress", "on_hold", "done", "cancelled"] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  open: "Open",
  in_progress: "In progress",
  on_hold: "On hold",
  done: "Done",
  cancelled: "Cancelled",
};
export const ACTIVE_STATUSES: Status[] = ["open", "in_progress", "on_hold"];

export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<Priority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

export const INTERVAL_UNITS = ["day", "week", "month", "year"] as const;
export type IntervalUnit = (typeof INTERVAL_UNITS)[number];

export const ASSET_CATEGORIES = [
  "HVAC",
  "Plumbing",
  "Electrical",
  "Fire & life safety",
  "Roofing",
  "Audio / video / lighting",
  "Kitchen",
  "Grounds",
  "Vehicles",
  "Furniture & fixtures",
  "Other",
];

/** The standard trades plus any this organisation added, with "Other" kept last. */
export function tradesFor(org: { customTrades?: string[] | null } | null | undefined): string[] {
  const extra = (org?.customTrades ?? []).filter((t) => !ASSET_CATEGORIES.some((c) => c.toLowerCase() === t.toLowerCase()));
  return [...ASSET_CATEGORIES.filter((c) => c !== "Other"), ...extra, "Other"];
}
