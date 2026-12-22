"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { APP_NAME } from "@/lib/constants";
import { quickActions, onScreen, moreTools, mobileShortcuts, shortcuts, type NavScreen, type NavTab } from "@/lib/nav";
import { Icon } from "./icon";
import { GroupLabel, GroupSummary } from "./nested-list";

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
  const mobile = mobileShortcuts(tabs);
  const actions = quickActions(tabs, admin);
  const tools = moreTools(tabs, admin, account);
  const term = search.trim();
  const matched = term ? tools.search(term) : [];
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

  function item(s: (typeof mobile)[number], compact = false) {
    const label = compact && s.href === "/work-orders" ? "Work" : compact && s.href === "/upkeep" ? "Upkeep" : s.label;
    return (
      <Link key={s.href} href={s.href} aria-current={current(s) ? "page" : undefined}>
        <Icon name={s.icon} />
        {label}
      </Link>
    );
  }
  function more(compact: boolean) {
    const other = tools.additional(compact);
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
    <Link key={s.href} href={s.href} className="st-page-link" onClick={close} aria-current={current(s) ? "page" : undefined}>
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
        {mobile.filter((s) => s.href === "/dashboard" || s.href === "/work-orders").map((s) => item(s, true))}
        {actions.length > 0 && (
          <button type="button" aria-label="Create" aria-haspopup="dialog" onClick={() => create.current?.showModal()}>
            <span className="st-create">
              <Icon name="plus" className="size-6" />
            </span>
          </button>
        )}
        {mobile.filter((s) => s.href === "/upkeep" || s.href === "/inventory").map((s) => item(s, true))}
        {more(true)}
      </nav>
      <dialog
        ref={directory}
        aria-label="All tools"
        className="st-dialog st-more no-print"
        data-searching={!!term || undefined}
        onClose={() => {
          setSearch("");
          directory.current?.querySelectorAll("details[open]").forEach(el => el.removeAttribute("open"));
        }}
        onClick={e => { if (e.target === directory.current) close(); }}
      >
        <div className="st-more-body">
          <div className="st-more-head">
            <div className="st-dialog-head">
              <h2>More tools</h2>
              <button type="button" aria-label="Close" className="rounded-full bg-white text-brand-dark" onClick={close}>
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
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape") {
                    e.preventDefault();
                    close();
                  } else if (e.key === "Enter" && matched.length === 1) {
                    e.preventDefault();
                    directory.current?.querySelector<HTMLAnchorElement>(".st-more-pages a")?.click();
                  }
                }}
                onChange={e => setSearch(e.target.value)}
              />
            </label>
          </div>
          <div className="st-more-pages" key={term ? "search" : "browse"}>
            {term ? (
              matched.length ? <div className="st-tree divide-y divide-slate-100">{matched.map(destination)}</div> :
              <p role="status" className="py-6 text-center text-sm text-slate-600">No matching pages.</p>
            ) : <>
              {tools.featured.length > 0 && <div className="st-more-shortcuts">
                {tools.featured.map(s => (
                  <Link key={s.href} href={s.href} aria-label={s.label} onClick={close} aria-current={current(s) ? "page" : undefined}>
                    <span className="st-symbol" data-icon={s.icon}>
                      <Icon name={s.icon} className="size-[22px]" />
                    </span>
                    {s.href === "/inventory/storage" ? "Storage" : s.label}
                  </Link>
                ))}
              </div>}
              <div className="st-tree empty:hidden">
                {tools.groups(small).map(({ label, icon, items }) => {
                  if (items.length === 1) {
                    const only = items[0];
                    return <div key={label} className="st-branch">
                      <Link href={only.href} onClick={close} className="st-toggle" aria-current={current(only) ? "page" : undefined}>
                        <GroupLabel title={only.label} icon={icon} />
                      </Link>
                    </div>;
                  }
                  const preview = items.slice(0, 2).map(i => i.href === "/settings" ? "Settings" : i.label);
                  return <details key={label} name="more-group" className="st-branch" data-current={items.some(current) || undefined}
                    onToggle={e => {
                      if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: "nearest" });
                    }}>
                    <GroupSummary icon={icon} title={label}
                      summary={<span aria-hidden="true">{preview.join(" · ")}</span>} />
                    <div className="st-contents divide-y divide-slate-100">{items.map(destination)}</div>
                  </details>;
                })}
              </div>
            </>}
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
            <button type="button" className="st-dismiss" onClick={close}>
              Close <Icon name="close" className="size-4" />
            </button>
          </div>
          {actions.map(s => path === "/projects" && s.href === "/projects#new-project" ?
            <a key={s.href} href={s.href} onClick={close}>{s.label}</a> : destination(s))}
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
