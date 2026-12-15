"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ICONS: Record<string, React.ReactNode> = {
  dashboard: <path d="M4 13h6V4H4zm10 7h6v-9h-6zM4 20h6v-4H4zM14 4v4h6V4z" strokeLinejoin="round" />,
  work: <path d="M9 5h10M9 12h10M9 19h10M4.5 5h.01M4.5 12h.01M4.5 19h.01" strokeLinecap="round" />,
  assets: <path d="M12 3 4 7v10l8 4 8-4V7zm0 0v18M4 7l8 4 8-4" strokeLinejoin="round" />,
  maintenance: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 3v4m8-4v4M4 10h16m-11 5 2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  vendors: <path d="M3 7h11v9H3zm11 3h4l3 3v3h-7zM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" strokeLinejoin="round" />,
  thermostats: <path d="M12 4a2 2 0 0 0-2 2v7.5a4 4 0 1 0 4 0V6a2 2 0 0 0-2-2zm0 6v6" strokeLinecap="round" strokeLinejoin="round" />,
  locations: <path d="M4 20V6l8-3 8 3v14M9 20v-5h6v5M9 9h.01M15 9h.01M9 12h.01M15 12h.01" strokeLinecap="round" strokeLinejoin="round" />,
  compliance: <path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6zm-3 9 2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />,
  invoices: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zm3 5h6m-6 4h6m-6 4h3" strokeLinecap="round" strokeLinejoin="round" />,
  utilities: <path d="M13 3 5 14h6l-1 7 8-11h-6z" strokeLinejoin="round" />,
  capital: <path d="M5 20V11m7 9V4m7 16v-6M3 20h18" strokeLinecap="round" />,
  map: <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zm0 0v14m6-12v14" strokeLinejoin="round" />,
  messages: <path d="M4 5h16v11H9l-5 4z" strokeLinejoin="round" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeLinecap="round" strokeWidth="3" />,
  clients: <path d="M3 20V9l5-3v14m0 0V4l8 3v13m0 0v-9l5 2v7M2 20h20" strokeLinecap="round" strokeLinejoin="round" />,
  walk: (
    <>
      <path d="M4 8h3l1.5-2h7L17 8h3v11H4z" strokeLinejoin="round" />
      <circle cx="12" cy="13" r="3.2" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1" strokeLinecap="round" />
    </>
  ),
};

const ITEMS: { href: string; label: string; short: string; icon: string; desktopOnly?: boolean }[] = [
  { href: "/dashboard", label: "Dashboard", short: "Home", icon: "dashboard" },
  { href: "/work-orders", label: "Work orders", short: "Work", icon: "work" },
  { href: "/calendar", label: "Calendar", short: "Calendar", icon: "maintenance", desktopOnly: true },
  { href: "/walkthroughs", label: "Walkthroughs", short: "Walk", icon: "walk" },
  { href: "/map", label: "Map", short: "Map", icon: "map", desktopOnly: true },
  { href: "/assets", label: "Assets", short: "Assets", icon: "assets" },
  { href: "/maintenance", label: "Maintenance", short: "Upkeep", icon: "maintenance", desktopOnly: true },
  { href: "/compliance", label: "Compliance", short: "Comply", icon: "compliance", desktopOnly: true },
  { href: "/vendors", label: "Vendors", short: "Vendors", icon: "vendors", desktopOnly: true },
  { href: "/invoices", label: "Invoices", short: "Bills", icon: "invoices", desktopOnly: true },
  { href: "/capital", label: "Capital plan", short: "Capital", icon: "capital", desktopOnly: true },
  { href: "/utilities", label: "Utilities", short: "Utilities", icon: "utilities", desktopOnly: true },
  { href: "/thermostats", label: "Thermostats", short: "Temps", icon: "thermostats", desktopOnly: true },
  { href: "/locations", label: "Locations", short: "Places", icon: "locations", desktopOnly: true },
  { href: "/settings", label: "Settings", short: "Settings", icon: "settings", desktopOnly: true },
];

const on = (path: string, href: string) => path === href || path.startsWith(href + "/");

const CLIENTS = { href: "/clients", label: "Clients", short: "Clients", icon: "clients", desktopOnly: true };
const SETUP = { href: "/setup", label: "Setup walk", short: "Setup", icon: "walk", desktopOnly: true };
const PRICES = { href: "/price-book", label: "Price book", short: "Prices", icon: "invoices", desktopOnly: true };
const MESSAGES = { href: "/messages", label: "Messages", short: "Texts", icon: "messages", desktopOnly: true };
const MORE = { href: "/more", label: "More", short: "More", icon: "more" };

// A staff member's menu leaves out the screens an admin has switched off for them.
const allowed = (hidden: string[]) => ITEMS.filter((i) => !hidden.includes(i.href.slice(1)));

function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

export function SideNav({ hidden = [], siteAdmin = false, admin = false, unread = 0 }: { hidden?: string[]; siteAdmin?: boolean; admin?: boolean; unread?: number }) {
  const path = usePathname();
  const base = allowed(hidden);
  const at = base.findIndex((i) => i.href === "/vendors");
  const main = admin ? [...base.slice(0, at + 1), MESSAGES, ...base.slice(at + 1)] : base;
  const items = [...main, ...(siteAdmin ? [SETUP, PRICES, CLIENTS] : [])];
  return (
    <nav className="flex flex-col gap-1" aria-label="Main">
      {items.map((i) => {
        const active = path === i.href || path.startsWith(i.href + "/");
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
              active ? "bg-brand-soft text-brand-dark" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Icon name={i.icon} />
            {i.label}
            {i.href === "/messages" && unread > 0 && (
              <span data-unread-badge className="ml-auto rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-white">{unread}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomNav({ hidden = [] }: { hidden?: string[] }) {
  const path = usePathname();
  // On a phone the bottom bar shows the everyday screens; the rest are under More.
  const PHONE = [...allowed(hidden).filter((i) => !i.desktopOnly), MORE];
  return (
    <nav
      aria-label="Main"
      className="no-print fixed inset-x-0 bottom-0 z-20 flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {PHONE.map((i) => {
        const active =
          i.href === "/more"
            ? on(path, "/more") || on(path, "/messages") || on(path, "/clients") || on(path, "/setup") || on(path, "/price-book") || ITEMS.some((x) => x.desktopOnly && on(path, x.href))
            : on(path, i.href);
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium ${
              active ? "text-brand" : "text-slate-500"
            }`}
          >
            <Icon name={i.icon} />
            <span className="truncate">{i.short}</span>
          </Link>
        );
      })}
    </nav>
  );
}
