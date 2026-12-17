// The menu: five tabs, each holding a few screens. Shared by the top bar, the
// phone's bottom bar and the Home screen, so they always agree.

export type NavScreen = { href: string; label: string; also?: string[] };
export type NavTab = { key: string; label: string; icon: string; href: string; screens: NavScreen[] };

type Who = { hidden: string[]; siteAdmin: boolean };

const ALL: { key: string; label: string; icon: string; screens: (NavScreen & { needs?: string[]; siteAdmin?: boolean })[] }[] = [
  { key: "home", label: "Home", icon: "home", screens: [{ href: "/dashboard", label: "Home" }] },
  {
    key: "work",
    label: "Work",
    icon: "work",
    screens: [
      { href: "/work-orders", label: "Work orders", needs: ["work-orders"] },
      { href: "/calendar", label: "Calendar", needs: ["calendar"] },
      { href: "/cleaning", label: "Cleaning", needs: ["calendar"] },
      { href: "/walkthroughs", label: "Walkthroughs", needs: ["walkthroughs"] },
    ],
  },
  {
    key: "upkeep",
    label: "Recurring",
    icon: "upkeep",
    // one screen for recurring tasks and required inspections
    screens: [{ href: "/upkeep", label: "Recurring work", needs: ["maintenance", "compliance"], also: ["/maintenance", "/compliance"] }],
  },
  {
    key: "buildings",
    label: "Buildings",
    icon: "buildings",
    screens: [
      { href: "/locations", label: "Locations", needs: ["locations"] },
      { href: "/assets", label: "Assets", needs: ["assets"] },
      { href: "/map", label: "Map", needs: ["map"] },
      { href: "/thermostats", label: "Thermostats", needs: ["thermostats"] },
      { href: "/utilities", label: "Utilities", needs: ["utilities"] },
      { href: "/projects", label: "Projects", needs: ["capital"] },
      { href: "/capital", label: "Capital plan", needs: ["capital"] },
    ],
  },
  {
    key: "vendors",
    label: "Vendors",
    icon: "vendors",
    screens: [
      { href: "/vendors", label: "Vendors", needs: ["vendors"] },
      { href: "/invoices", label: "Invoices", needs: ["invoices"] },
      { href: "/price-book", label: "Price book", siteAdmin: true },
    ],
  },
];

/** The tabs and screens this person can open. A tab with nothing in it is left out. */
export function navFor({ hidden, siteAdmin }: Who): NavTab[] {
  return ALL.map((t) => {
    const screens = t.screens
      // a screen shows when at least one of the permissions it needs is switched on
      .filter((s) => (!s.siteAdmin || siteAdmin) && (!s.needs || s.needs.some((n) => !hidden.includes(n))))
      .map(({ href, label, also }) => ({ href, label, also }));
    return { key: t.key, label: t.label, icon: t.icon, href: screens[0]?.href ?? "", screens };
  }).filter((t) => t.screens.length > 0);
}

const under = (path: string, href: string) => path === href || path.startsWith(href + "/");

export const onScreen = (path: string, s: NavScreen) => under(path, s.href) || (s.also ?? []).some((a) => under(path, a));

/** The tab the current address belongs to, if any (Messages and Settings belong to none). */
export function tabOf(tabs: NavTab[], path: string): NavTab | null {
  return tabs.find((t) => t.screens.some((s) => onScreen(path, s))) ?? null;
}
