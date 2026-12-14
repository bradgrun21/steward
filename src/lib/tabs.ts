// The screens an admin can switch off for a staff member. Dashboard, More and
// Settings (their own password) are always available. The key is the first
// part of the screen's address.

export const TABS = [
  { key: "work-orders", label: "Work orders" },
  { key: "calendar", label: "Calendar" },
  { key: "walkthroughs", label: "Walkthroughs" },
  { key: "map", label: "Map" },
  { key: "assets", label: "Assets" },
  { key: "maintenance", label: "Maintenance" },
  { key: "compliance", label: "Compliance" },
  { key: "vendors", label: "Vendors" },
  { key: "invoices", label: "Invoices" },
  { key: "capital", label: "Capital plan" },
  { key: "utilities", label: "Utilities" },
  { key: "thermostats", label: "Thermostats" },
  { key: "locations", label: "Locations" },
] as const;

export type TabKey = (typeof TABS)[number]["key"];

const KEYS = new Set<string>(TABS.map((t) => t.key));

/** Keeps only real tab names, so a stored list can never hide something unexpected. */
export function cleanTabs(list: unknown): TabKey[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((k): k is TabKey => typeof k === "string" && KEYS.has(k)))];
}

/** Reads the "can see" checkboxes of a form and returns the tabs left unticked. */
export function hiddenFromForm(fd: FormData): TabKey[] {
  const shown = new Set(fd.getAll("tab").map(String));
  return TABS.map((t) => t.key).filter((k) => !shown.has(k));
}

export function tabLabel(key: string): string {
  return TABS.find((t) => t.key === key)?.label ?? key;
}
