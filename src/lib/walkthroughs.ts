export const ACTIONS = ["in_house", "work_order", "visit", "wait", "not_yet"] as const;
export type WalkAction = (typeof ACTIONS)[number];

export const ACTION_LABEL: Record<WalkAction, string> = {
  work_order: "Vendor work order",
  in_house: "In house",
  visit: "Visit list",
  wait: "Wait",
  not_yet: "Not yet",
};

export const ACTION_HINT: Record<WalkAction, string> = {
  work_order: "May notify a vendor",
  in_house: "Create a team work order",
  visit: "Add to a vendor's next visit",
  wait: "Keep an eye on it",
  not_yet: "Needs doing, but later",
};

// Each action has its own symbol so it never depends on colour alone.
export const ACTION_STYLE: Record<WalkAction, { icon: string; style: string }> = {
  work_order: { icon: "→", style: "bg-sky-100 text-sky-900" },
  in_house: { icon: "⌂", style: "bg-emerald-100 text-emerald-900" },
  visit: { icon: "＋", style: "bg-violet-100 text-violet-900" },
  wait: { icon: "‖", style: "bg-amber-100 text-amber-900" },
  not_yet: { icon: "◌", style: "bg-slate-200 text-slate-700" },
};

/** A short title from the first line of a note. */
export function titleFrom(note: string | null, fallback: string): string {
  const first = (note ?? "").split(/[\n.]/)[0].trim();
  return (first || fallback).slice(0, 120);
}
