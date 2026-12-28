"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { ThreadRow } from "@/lib/inbox";

const FILTERS = ["All", "Unread", "Vendors", "Staff", "Unknown"] as const;
type Filter = (typeof FILTERS)[number];

const COLORS = ["bg-sky-700", "bg-violet-700", "bg-teal-700", "bg-rose-700", "bg-indigo-700", "bg-emerald-700"];

function initials(name: string): string {
  const words = name.replace(/[^\p{L}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "?";
}

function when(iso: string, timezone: string): string {
  const d = new Date(iso);
  const day = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: timezone });
  const now = new Date();
  if (day(d) === day(now)) return d.toLocaleTimeString("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" });
  if (day(d) === day(new Date(now.getTime() - 86400000))) return "Yesterday";
  if (now.getTime() - d.getTime() < 6 * 86400000) return d.toLocaleDateString("en-US", { timeZone: timezone, weekday: "short" });
  return d.toLocaleDateString("en-US", { timeZone: timezone, month: "short", day: "numeric" });
}

function tag(t: ThreadRow): { text: string; style: string } {
  if (t.kind === "Unknown number") return { text: "Unknown sender", style: "bg-amber-100 text-amber-900" };
  if (t.lastAuto && !t.unread) return { text: t.job ? `Steward · job #${t.job}` : "Steward", style: "bg-slate-100 text-slate-700" };
  const who = t.kind;
  const style = t.kind === "Vendor" ? "bg-sky-100 text-sky-800" : t.kind === "Staff" ? "bg-violet-100 text-violet-800" : "bg-slate-100 text-slate-700";
  return { text: t.job ? `${who} · job #${t.job}` : who, style };
}

/** The conversations down the left of the Messages screen, with filters and search. */
export function ThreadList({ threads, timezone }: { threads: ThreadRow[]; timezone: string }) {
  const pathname = usePathname();
  const [filter, setFilter] = useState<Filter>("All");
  const [q, setQ] = useState("");
  const open = pathname.match(/^\/messages\/(\d+)/)?.[1];
  const counts: Partial<Record<Filter, number>> = {
    Unread: threads.filter((t) => t.unread).length,
    Unknown: threads.filter((t) => t.kind === "Unknown number").length,
  };
  const words = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const shown = threads.filter(
    (t) =>
      (filter === "All" ||
        (filter === "Unread" && t.unread > 0) ||
        (filter === "Vendors" && t.kind === "Vendor") ||
        (filter === "Staff" && t.kind === "Staff") ||
        (filter === "Unknown" && t.kind === "Unknown number")) &&
      words.every((w) => t.search.includes(w)),
  );
  const active = shown.filter((t) => t.at);
  const quiet = shown.filter((t) => !t.at);

  const row = (t: ThreadRow) => {
    const g = tag(t);
    return (
      <Link
        key={t.phone}
        href={`/messages/${t.phone}`}
        data-thread={t.phone}
        data-unread={t.unread || undefined}
        aria-current={open === t.phone ? "page" : undefined}
        className={`flex items-center gap-2.5 border-l-4 px-2.5 py-2 ${open === t.phone ? "border-brand bg-emerald-50" : "border-transparent hover:bg-slate-50"}`}
      >
        <span
          aria-hidden
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white ${
            t.kind === "Unknown number" ? "bg-amber-700" : COLORS[Number(t.phone.slice(-3)) % COLORS.length]
          }`}
        >
          {t.kind === "Unknown number" ? "?" : initials(t.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={`truncate ${t.unread ? "font-bold text-slate-900" : "font-semibold text-slate-800"}`}>{t.name}</span>
            {t.at && <span className="shrink-0 text-xs text-slate-500">{when(t.at, timezone)}</span>}
          </span>
          <span className={`block truncate text-sm ${t.unread ? "font-semibold text-slate-900" : "text-slate-500"}`}>
            {t.at ? `${t.lastOut ? "You: " : ""}${t.last}` : "No texts yet"}
          </span>
          <span className="mt-1 flex items-center gap-1.5">
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${g.style}`}>{g.text}</span>
            {t.unread > 0 && <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-white">{t.unread} new</span>}
          </span>
        </span>
      </Link>
    );
  };

  return (
    <div data-thread-list className={`${open || pathname !== "/messages" ? "hidden lg:flex" : "flex"} min-h-0 min-w-0 flex-col lg:border-r lg:border-slate-200`}>
      <div className="shrink-0 space-y-2 p-2.5">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              data-filter={f}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={`rounded-full border px-2 py-1.5 text-[13px] font-medium ${filter === f ? "border-brand bg-brand text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
            >
              {f}
              {counts[f] ? ` ${counts[f]}` : ""}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search names, numbers, job #"
          aria-label="Search conversations"
          className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 sm:text-sm"
        />
      </div>
      <div className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain border-t border-slate-100">
        {active.map(row)}
        {quiet.length > 0 && <p className="bg-slate-50 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Not texted yet</p>}
        {quiet.map(row)}
        {shown.length === 0 && (
          <p className="px-3 py-8 text-center text-sm text-slate-500">
            {threads.length === 0 ? "No messages yet. Texts you send to vendors, and anything texted to your number, show up here." : "Nothing matches."}
          </p>
        )}
      </div>
    </div>
  );
}
