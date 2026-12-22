"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { APP_NAME } from "@/lib/constants";
import { quickActions, onScreen, shortcuts, type NavScreen, type NavTab } from "@/lib/nav";
import { Icon } from "./icon";

export function Logo() {
  return (
    <Link href="/dashboard" className="st-logo" aria-label={`${APP_NAME} home`}>
      <svg aria-hidden="true" viewBox="0 0 34 26" width="33" height="26">
        <path fill="currentColor" d="M1 14 17 2v7L1 21z" />
        <path fill="#4ec99f" d="M17 2 33 14v7L17 9z" />
      </svg>
      <span>{APP_NAME}</span>
    </Link>
  );
}

export function Navigation({ tabs, admin, account }: { tabs: NavTab[]; admin: boolean; account: NavScreen[] }) {
  const path = usePathname();
  const directory = useRef<HTMLDialogElement>(null);
  const create = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  const [small, setSmall] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const primary = shortcuts(tabs);
  const pinned = primary.flatMap((g) => g.items);
  const mobile = pinned.filter((s) => ["/dashboard", "/work-orders", "/upkeep"].includes(s.href));
  const actions = quickActions(tabs, admin);
  const screens = (...groups: string[]) => tabs.filter((t) => groups.includes(t.key)).flatMap((t) => t.screens);
  const sections = [
    { label: "Supplies", items: screens("inventory"), featured: true },
    { label: "Field work", items: screens("home", "work", "upkeep") },
    { label: "Facilities", items: screens("buildings", "vendors") },
    { label: "Expenses and planning", items: screens("expenses", "planning") },
    {
      label: "Workspace",
      items: [
        ...(admin
          ? [
              { href: "/needs-you", label: "Steward suggestions" },
              { href: "/brief", label: "Morning brief" },
              { href: "/messages", label: "Messages" },
            ]
          : []),
        ...account,
      ],
    },
  ];
  const term = search.trim().toLowerCase();
  const visible = (compact: boolean) => (compact ? mobile : [...pinned, { href: "/settings", label: "Settings" }]);
  const additional = (s: NavScreen, compact: boolean) =>
    !visible(compact).some((v) => v.href === s.href) && s.href !== "/messages" && s.href !== "/clients";
  const matched = sections
    .map((g) => ({
      ...g,
      items: g.items.filter((s) =>
        term
          ? `${g.label} ${s.label} ${s.href} ${pinned.find((p) => p.href === s.href)?.label ?? ""}`
              .toLowerCase()
              .includes(term)
          : g.featured || additional(s, small),
      ),
    }))
    .filter((g) => g.items.length > 0);
  const current = (s: NavScreen) => onScreen(path, s);
  const close = () => {
    directory.current?.close();
    create.current?.close();
  };
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        setSmall(window.matchMedia("(width < 64rem)").matches);
        directory.current?.showModal();
        searchInput.current?.focus();
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);

  function item(s: (typeof pinned)[number], compact = false) {
    const label = compact && s.href === "/work-orders" ? "Work" : compact && s.href === "/upkeep" ? "Upkeep" : s.label;
    return (
      <Link key={s.href} href={s.href} aria-current={current(s) ? "page" : undefined}>
        <Icon name={s.icon} />
        {label}
      </Link>
    );
  }
  function more(compact: boolean) {
    const other = sections.flatMap((g) => g.items).filter((s) => additional(s, compact));
    if (!other.length) return null;
    const active = other.some(current);
    return (
      <button
        type="button"
        aria-haspopup="dialog"
        data-active={active || undefined}
        onClick={() => {
          setSmall(compact);
          directory.current?.showModal();
          if (!compact) searchInput.current?.focus();
        }}
      >
        <Icon name="more" />
        {compact ? (
          "More"
        ) : (
          <>
            More tools <kbd>⌘ K</kbd>
          </>
        )}
      </button>
    );
  }
  const destination = (s: NavScreen) => (
    <Link key={s.href} href={s.href} onClick={close} aria-current={current(s) ? "page" : undefined}>
      {s.href === "/inventory" && <Icon name="inventory" />}
      {s.href === "/inventory/storage" && <Icon name="buildings" />}
      {s.label}
    </Link>
  );
  return (
    <>
      <aside className="no-print st-sidebar">
        <Logo />
        <nav aria-label="Main">
          {primary.map((group) => (
            <div key={group.label}>
              <p>{group.label}</p>
              {group.items.map((s) => item(s))}
            </div>
          ))}
          {more(false)}
        </nav>
        <Link
          href="/settings"
          className="st-settings"
          aria-current={current({ href: "/settings", label: "Settings" }) ? "page" : undefined}
        >
          <Icon name="settings" /> Settings
        </Link>
      </aside>
      <nav className="no-print st-dock" aria-label="Main">
        {mobile.filter((s) => s.href !== "/upkeep").map((s) => item(s, true))}
        {actions.length > 0 && (
          <button type="button" aria-label="Create" aria-haspopup="dialog" onClick={() => create.current?.showModal()}>
            <span className="st-create">
              <Icon name="plus" className="size-6" />
            </span>
          </button>
        )}
        {mobile.filter((s) => s.href === "/upkeep").map((s) => item(s, true))}
        {more(true)}
      </nav>
      <dialog
        ref={directory}
        aria-label="All tools"
        className="st-dialog no-print"
        onClose={() => setSearch("")}
        onClick={(e) => {
          if (e.target === directory.current) close();
        }}
      >
        <div className="st-directory">
          <div className="st-dialog-head">
            <h2>More tools</h2>
            <button type="button" aria-label="Close" onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          <label className="st-search">
            <Icon name="search" />
            <input
              ref={searchInput}
              type="search"
              aria-label="Find a page"
              placeholder="Search all pages"
              value={search}
              onKeyDown={(e) => {
                if (e.key === "Enter" && term && matched.length === 1 && matched[0].items.length === 1) {
                  e.preventDefault();
                  directory.current?.querySelector<HTMLAnchorElement>("a")?.click();
                }
              }}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div className="st-tool-groups">
            {matched.map((g) => (
              <div key={g.label} className={g.featured ? "st-supplies" : undefined}>
                <h3 className={g.featured ? "sr-only" : undefined}>{g.label}</h3>
                {g.items.map(destination)}
              </div>
            ))}
            {!matched.length && <p role="status">No matching pages.</p>}
          </div>
        </div>
      </dialog>
      <dialog
        ref={create}
        aria-label="Create"
        className="st-dialog no-print"
        onClick={(e) => {
          if (e.target === create.current) close();
        }}
      >
        <div className="st-directory">
          <div className="st-dialog-head">
            <h2>Create</h2>
            <button type="button" aria-label="Close" onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          {actions.map(destination)}
        </div>
      </dialog>
    </>
  );
}

export function AskDialog({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className="st-ask"
        aria-label="Ask Steward"
        aria-haspopup="dialog"
        onClick={() => ref.current?.showModal()}
      >
        <Icon name="chat" />
        <span className="hidden sm:inline">Ask Steward</span>
      </button>
      <dialog
        className="st-dialog"
        aria-label="Ask Steward"
        ref={ref}
        onClick={(e) => {
          if (e.target === ref.current || (e.target as Element).closest("a")) ref.current?.close();
        }}
      >
        <div className="relative">
          <button
            type="button"
            aria-label="Close"
            className="absolute right-2 top-1 grid size-10 place-items-center"
            onClick={() => ref.current?.close()}
          >
            <Icon name="close" />
          </button>
          {children}
        </div>
      </dialog>
    </>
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
      className={`relative grid size-11 place-items-center rounded-full ${active ? "bg-brand-soft text-brand-dark" : "text-slate-700 hover:bg-slate-100"}`}
    >
      <Icon name="inbox" />
      {unread > 0 && (
        <span
          data-unread-badge
          className="absolute right-0 top-0 grid h-5 min-w-5 place-items-center rounded-full border-2 border-white bg-red-600 px-1 text-xs font-bold text-white"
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
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && ref.current?.open) {
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("keydown", esc);
    document.addEventListener("click", close);
    return () => {
      document.removeEventListener("keydown", esc);
      document.removeEventListener("click", close);
    };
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
        className="grid size-11 cursor-pointer list-none place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand-dark [&::-webkit-details-marker]:hidden"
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
