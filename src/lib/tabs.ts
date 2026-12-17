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

/** Screens that stay off for an organisation until an admin switches them on in Settings. */
export const EXTRAS: { key: TabKey; label: string; hint: string }[] = [
  { key: "thermostats", label: "Thermostats", hint: "Connected thermostats, their readings and alerts." },
  { key: "utilities", label: "Utilities", hint: "Electric, water and gas bills, with usage tracked over time." },
];

/** The extra screens this organisation has not switched on. Hidden for everyone, admins included. */
export function extrasOff(org: { extras?: string[] | null }): TabKey[] {
  return EXTRAS.map((e) => e.key).filter((k) => !(org.extras ?? []).includes(k));
}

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
