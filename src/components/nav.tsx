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
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1" strokeLinecap="round" />
    </>
  ),
};

const ITEMS = [
  { href: "/dashboard", label: "Dashboard", short: "Home", icon: "dashboard" },
  { href: "/work-orders", label: "Work orders", short: "Work", icon: "work" },
  { href: "/assets", label: "Assets", short: "Assets", icon: "assets" },
  { href: "/maintenance", label: "Maintenance", short: "Upkeep", icon: "maintenance" },
  { href: "/vendors", label: "Vendors", short: "Vendors", icon: "vendors" },
  { href: "/thermostats", label: "Thermostats", short: "Temps", icon: "thermostats", desktopOnly: true },
  { href: "/locations", label: "Locations", short: "Places", icon: "locations", desktopOnly: true },
  { href: "/settings", label: "Settings", short: "Settings", icon: "settings" },
];

function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

export function SideNav() {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-1" aria-label="Main">
      {ITEMS.map((i) => {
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
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomNav() {
  const path = usePathname();
  return (
    <nav
      aria-label="Main"
      className="no-print fixed inset-x-0 bottom-0 z-20 flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {ITEMS.filter((i) => !("desktopOnly" in i)).map((i) => {
        const active = path === i.href || path.startsWith(i.href + "/");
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
