"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { quickActions, onScreen, tabOf, type NavTab } from "@/lib/nav";

const ICONS: Record<string, React.ReactNode> = {
  expenses: <path d="M5 3h14v18l-4-2-3 2-3-2-4 2zM8 8h8M8 12h5" />,
  planning: <path d="M3 3v18h18M8 17v-4m5 4V8m5 9V4" />,
  more: <path d="M5 12h.1m6.9 0h.1m6.9 0h.1" strokeWidth="4" strokeLinecap="round" />,
  home: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" strokeLinejoin="round" />,
  work: <path d="M9 5h10M9 12h10M9 19h10M4.5 5h.01M4.5 12h.01M4.5 19h.01" strokeLinecap="round" />,
  upkeep: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 3v4m8-4v4M4 10h16m-11 5 2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  buildings: (
    <path
      d="M4 20V6l8-3 8 3v14M9 20v-5h6v5M9 9h.01M15 9h.01M9 12h.01M15 12h.01"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  vendors: (
    <path
      d="M3 7h11v9H3zm11 3h4l3 3v3h-7zM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"
      strokeLinejoin="round"
    />
  ),
  inbox: <path d="M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5" strokeLinecap="round" strokeLinejoin="round" />,
};

export function NavIcon({ name, className = "h-5 w-5" }: { name: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`${className} shrink-0`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden
    >
      {ICONS[name]}
    </svg>
  );
}

/** The row of tabs under the top bar (computers and tablets). */
export function TopTabs({ tabs }: { tabs: NavTab[] }) {
  const path = usePathname();
  const current = tabOf(tabs, path);
  return (
    <nav aria-label="Main" className="hidden gap-1 lg:flex">
      {tabs.map((t) => {
        const active = current?.key === t.key;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`border-b-[3px] px-3.5 pb-2.5 pt-3 text-[15px] font-semibold ${
              active ? "border-brand text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The screens inside the current tab, as small buttons. Hidden when the tab has only one screen. */
export function SubNav({ tabs }: { tabs: NavTab[] }) {
  const path = usePathname();
  const current = tabOf(tabs, path);
  if (!current || current.screens.length < 2) return null;
  return (
    <nav
      aria-label={current.label}
      className="no-print mx-auto flex w-full max-w-6xl flex-wrap gap-1 px-4 pt-4 sm:gap-2 sm:px-6 lg:px-8"
    >
      {current.screens.map((s) => {
        const active = onScreen(path, s);
        return (
          <Link
            key={s.href}
            href={s.href}
            aria-current={active ? "page" : undefined}
            className={`shrink-0 rounded-full border px-2 py-2 text-[13px] sm:px-3.5 sm:text-sm font-semibold ${
              active ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {s.label}
          </Link>
        );
      })}
    </nav>
  );
}

function Sheet({
  label,
  active,
  links,
}: {
  label: string;
  active?: boolean;
  links: { href: string; label: string }[];
}) {
  const ref = useRef<HTMLDialogElement>(null);
  if (!links.length) return null;
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        onClick={() => ref.current?.showModal()}
        className={`flex flex-1 flex-col items-center justify-center rounded-xl text-[11px] font-semibold ${active ? "bg-brand-soft text-brand" : "text-slate-500"}`}
      >
        {label === "More" ? (
          <>
            <NavIcon name="more" />
            More
          </>
        ) : (
          <span
            aria-hidden
            className="grid size-11 place-items-center rounded-full bg-brand text-3xl font-normal text-white"
          >
            +
          </span>
        )}
      </button>
      <dialog
        ref={ref}
        aria-label={label}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
        className="fixed inset-x-0 bottom-0 top-auto mx-auto max-h-[80dvh] w-full max-w-lg rounded-t-3xl backdrop:bg-black/35"
      >
        <div className="p-5 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold">{label}</h2>
            <button type="button" className="p-3 font-semibold text-brand" onClick={() => ref.current?.close()}>
              Close
            </button>
          </div>
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              onClick={() => ref.current?.close()}
              className="flex justify-between border-t border-slate-100 py-3 font-medium"
            >
              {l.label}
              <span aria-hidden className="text-brand">
                →
              </span>
            </Link>
          ))}
        </div>
      </dialog>
    </>
  );
}
export function BottomNav({ tabs, admin }: { tabs: NavTab[]; admin: boolean }) {
  const path = usePathname();
  const current = tabOf(tabs, path);
  const more = tabs.filter((t) => !["home", "work", "buildings"].includes(t.key));
  function item(key: string) {
    const t = tabs.find((t) => t.key === key);
    if (!t) return null;
    const active = t.key === current?.key;
    return (
      <Link
        href={t.href}
        aria-current={active ? "page" : undefined}
        className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl py-2 text-[11px] font-semibold ${active ? "bg-brand-soft text-brand-dark" : "text-slate-500"}`}
      >
        <NavIcon name={t.icon} />
        {t.label}
      </Link>
    );
  }
  return (
    <nav
      aria-label="Main"
      className="no-print fixed inset-x-0 bottom-0 z-20 flex px-1 pt-1 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {item("home")}
      {item("work")}
      <Sheet label="Create" links={quickActions(tabs, admin)} />
      {item("buildings")}
      <Sheet
        label="More"
        active={!!current && more.includes(current)}
        links={[
          ...more,
          ...(admin ? [{ href: "/reports/monthly", label: "Monthly report" }] : []),
          { href: "/settings", label: "Settings" },
        ]}
      />
    </nav>
  );
}

/** Messages, as an inbox icon with the number of unread texts. */
export function InboxLink({ unread }: { unread: number }) {
  const path = usePathname();
  const active = path === "/messages" || path.startsWith("/messages/");
  return (
    <Link
      href="/messages"
      aria-label={unread ? `Messages, ${unread} unread` : "Messages"}
      aria-current={active ? "page" : undefined}
      className={`relative grid h-10 w-10 place-items-center rounded-full ${active ? "bg-brand-soft text-brand-dark" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
    >
      <NavIcon name="inbox" />
      {unread > 0 && (
        <span
          data-unread-badge
          className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-2 border-white bg-red-600 px-1 text-[11px] font-bold text-white"
        >
          {unread}
        </span>
      )}
    </Link>
  );
}

/** Your initials: the things you open rarely, and signing out. */
export function UserMenu({
  name,
  role,
  links,
  logout,
}: {
  name: string;
  role: string;
  links: { href: string; label: string }[];
  logout: () => Promise<void>;
}) {
  const path = usePathname();
  const ref = useRef<HTMLDetailsElement>(null);
  // close after moving to another screen, or when clicking elsewhere
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [path]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <details ref={ref} className="relative" data-user-menu>
      <summary
        aria-label={`${name}: settings and sign out`}
        className="grid h-10 w-10 cursor-pointer list-none place-items-center rounded-full bg-brand text-sm font-bold text-white [&::-webkit-details-marker]:hidden"
      >
        {initials}
      </summary>
      <div className="absolute right-0 top-12 z-30 w-56 rounded-xl border border-slate-200 bg-white p-1.5 text-sm shadow-xl">
        <p className="px-3 pb-1 pt-2 text-xs text-slate-500">
          <span className="block truncate font-semibold text-slate-800">{name}</span>
          {role}
        </p>
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="block rounded-lg px-3 py-2 font-medium text-slate-700 hover:bg-slate-100"
          >
            {l.label}
          </Link>
        ))}
        <form action={logout} className="mt-1 border-t border-slate-100 pt-1">
          <button className="block w-full rounded-lg px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-100">
            Sign out
          </button>
        </form>
      </div>
    </details>
  );
}
