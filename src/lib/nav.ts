import { eventsEnabled } from "./events-switch";
export type NavScreen = { href: string; label: string; also?: string[]; exact?: boolean };
export type NavTab = { key: string; label: string; icon: string; href: string; screens: NavScreen[] };

type Who = { hidden: string[]; siteAdmin: boolean; inventory?: boolean };

const ALL: {
  key: string;
  label: string;
  icon: string;
  screens: (NavScreen & { needs?: string[]; siteAdmin?: boolean })[];
}[] = [
  { key: "home", label: "Home", icon: "home", screens: [{ href: "/dashboard", label: "Home" }] },
  {
    key: "work",
    label: "Work",
    icon: "work",
    screens: [
      { href: "/work-orders", label: "Work orders", needs: ["work-orders"] },
      { href: "/calendar", label: "Calendar", needs: ["calendar"] },
      ...(eventsEnabled ? [{ href: "/events", label: "Events", needs: ["calendar"] }] : []),
      { href: "/walkthroughs", label: "Walkthroughs", needs: ["walkthroughs"] },
    ],
  },
  {
    key: "buildings",
    label: "Locations",
    icon: "buildings",
    screens: [
      { href: "/locations", label: "Locations", needs: ["locations"] },
      { href: "/assets", label: "Equipment", needs: ["assets"] },
      { href: "/map", label: "Map", needs: ["map"] },
      { href: "/thermostats", label: "Thermostats", needs: ["thermostats"] },
    ],
  },
  {
    key: "inventory",
    label: "Supplies",
    icon: "inventory",
    screens: [
      { href: "/inventory", label: "Inventory", exact: true, also: ["/inventory/walk"] },
      { href: "/inventory/storage", label: "Storage locations" },
    ],
  },
  {
    key: "upkeep",
    label: "Maintenance",
    icon: "upkeep",
    screens: [
      {
        href: "/upkeep",
        label: "Tasks & inspections",
        needs: ["maintenance", "compliance"],
        also: ["/maintenance", "/compliance"],
      },
      ...(eventsEnabled ? [{ href: "/cleaning", label: "Cleaning", needs: ["calendar"] }] : []),
    ],
  },
  {
    key: "expenses",
    label: "Expenses",
    icon: "expenses",
    screens: [
      { href: "/invoices", label: "Invoices", needs: ["invoices"] },
      { href: "/utilities", label: "Utilities", needs: ["utilities"] },
      { href: "/price-book", label: "Price book", siteAdmin: true },
    ],
  },
  {
    key: "planning",
    label: "Planning",
    icon: "planning",
    screens: [
      { href: "/projects", label: "Projects", needs: ["capital"] },
      { href: "/capital", label: "Capital plan", needs: ["capital"] },
    ],
  },
  {
    key: "vendors",
    label: "Vendors",
    icon: "vendors",
    screens: [{ href: "/vendors", label: "Vendors", needs: ["vendors"] }],
  },
];

/** The tabs and screens this person can open. A tab with nothing in it is left out. */
export function navFor({ hidden, siteAdmin, inventory = false }: Who): NavTab[] {
  // The signed-in layout verifies pilot membership and building access before opting in.
  const supplies = inventory && !hidden.includes("assets") && !hidden.includes("locations");
  return ALL.filter((t) => t.key !== "inventory" || supplies).map((t) => {
    const screens = t.screens
      // a screen shows when at least one of the permissions it needs is switched on
      .filter((s) => (!s.siteAdmin || siteAdmin) && (!s.needs || s.needs.some((n) => !hidden.includes(n))))
      .map(({ href, label, also, exact }) => ({ href, label, also, exact }));
    return { key: t.key, label: t.label, icon: t.icon, href: screens[0]?.href ?? "", screens };
  }).filter((t) => t.screens.length > 0);
}

const under = (path: string, href: string) => path === href || path.startsWith(href + "/");

export const onScreen = (path: string, s: NavScreen) =>
  (s.exact ? path === s.href : under(path, s.href)) || (s.also ?? []).some((a) => under(path, a));

/** The tab the current address belongs to, if any (Messages and Settings belong to none). */
export function tabOf(tabs: NavTab[], path: string): NavTab | null {
  return tabs.find((t) => t.screens.some((s) => onScreen(path, s))) ?? null;
}

export function quickActions(tabs: NavTab[], admin: boolean) {
  const visible = new Set(tabs.flatMap((t) => t.screens.map((s) => s.href)));
  return [
    { base: "/work-orders", href: "/work-orders/new", label: "Work order" },
    { base: "/walkthroughs", href: "/walkthroughs", label: "Walkthrough" },
    { base: "/inventory", href: "/inventory/walk", label: "Scan supplies" },
    { base: "/inventory", href: "/inventory?mode=teach", label: "Inventory item" },
    { base: "/assets", href: "/assets/new", label: "Equipment" },
    { base: "/invoices", href: "/invoices/upload", label: "Upload invoice" },
    { base: "/projects", href: "/projects#new-project", label: "Project" },
  ].filter((a) => visible.has(a.base) && (a.base !== "/invoices" || admin));
}

/** Frequent destinations only. Resolve using the permitted screens, never the raw tab list. */
export function shortcuts(tabs: NavTab[]) {
  const screens = new Map(tabs.flatMap((tab) => tab.screens.map((screen) => [screen.href, screen] as const)));
  const pick = (
    href: string,
    icon: "home" | "work" | "calendar" | "upkeep" | "buildings" | "equipment" | "inventory" | "vendors" | "expenses",
    label?: string,
  ) => {
    const screen = screens.get(href);
    return screen ? [{ ...screen, icon, label: label ?? screen.label }] : [];
  };
  return [
    {
      label: "Workspace",
      items: [
        ...pick("/dashboard", "home", "Today"),
        ...pick("/work-orders", "work"),
        ...pick("/calendar", "calendar"),
        ...pick("/events", "calendar"),
        ...pick("/upkeep", "upkeep", "Maintenance"),
      ],
    },
    {
      label: "Manage",
      items: [
        ...pick("/locations", "buildings"),
        ...pick("/assets", "equipment"),
        ...pick("/inventory", "inventory"),
        ...pick("/vendors", "vendors"),
        ...pick("/invoices", "expenses"),
      ],
    },
  ].filter((g) => g.items.length);
}

// Leave a single secondary destination in the dock. More still includes
// maintenance when inventory has the slot.
export function mobileShortcuts(tabs: NavTab[]) {
  const pinned = shortcuts(tabs).flatMap(group => group.items);
  const secondary = pinned.some(s => s.href === "/inventory") ? "/inventory" : "/upkeep";
  return pinned.filter(s => s.href === "/dashboard" || s.href === "/work-orders" || s.href === secondary);
}

/** Build More exclusively from the signed-in user's allowed destinations. */
export function moreTools(tabs: NavTab[], admin: boolean, account: NavScreen[]) {
  const screens = (...keys: string[]) => tabs.filter(t => keys.includes(t.key)).flatMap(t => t.screens);
  const sections = [
    { label: "Field work", icon: "upkeep", items: screens("home", "work", "upkeep") },
    { label: "Facilities", icon: "buildings", items: screens("buildings", "inventory", "vendors") },
    { label: "Expenses & planning", icon: "expenses", items: screens("expenses", "planning") },
    {
      label: "Workspace", icon: "settings",
      items: [
        ...account,
        ...(admin ? [
          { href: "/needs-you", label: "Steward suggestions" },
          { href: "/brief", label: "Morning brief" },
          { href: "/messages", label: "Messages" },
        ] : []),
      ],
    },
  ] as const;
  const all = sections.flatMap(group => group.items);
  const featured = ([
    ["/projects", "board"], ["/assets", "equipment"], ["/inventory", "inventory"],
    ["/inventory/storage", "buildings"], ["/locations", "buildings"], ["/calendar", "calendar"],
  ] as const).flatMap(([href, icon]) => {
    const screen = all.find(item => item.href === href);
    return screen ? [{ ...screen, icon }] : [];
  }).slice(0, 4);
  const pinned = shortcuts(tabs).flatMap(g => g.items);
  const mobile = mobileShortcuts(tabs);
  function additional(compact: boolean) {
    const shown = new Set((compact ? mobile : pinned).map(s => s.href));
    if (!compact) shown.add("/settings");
    shown.add("/messages");
    shown.add("/clients");
    return all.filter(s => !shown.has(s.href));
  }
  function groups(compact: boolean) {
    const remaining = new Set(additional(compact).filter(s => !featured.some(f => f.href === s.href)));
    return sections.map(g => ({ ...g, items: g.items.filter(s => remaining.has(s)) })).filter(g => g.items.length);
  }
  function search(term: string) {
    const query = term.trim().toLowerCase();
    return sections.flatMap(g => g.items.filter(s => {
      const alias = pinned.find(p => p.href === s.href)?.label;
      const supplies = s.href.startsWith("/inventory") ? "supplies" : "";
      const closet = s.href === "/inventory/storage" ? "closet" : "";
      return [s.label, s.href, alias, supplies, closet, g.label].join(" ").toLowerCase().includes(query);
    }));
  }
  return { featured, additional, groups, search };
}
