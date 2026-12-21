"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { moveCard } from "@/app/actions/board";
import { COLUMNS, SOURCE_LABEL, type BoardCard, type BoardData, type ColumnKey } from "@/lib/board-columns";
import { PRIORITIES, PRIORITY_LABEL } from "@/lib/constants";
import { daysBetween, dueLabel, formatDate, formatSchedule } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { buttonClass, inputClass, secondaryButtonClass } from "./ui";

type Filters = {
  q: string;
  building: string;
  cats: string[];
  vendor: string;
  person: string;
  priority: string;
  source: string;
  overdue: boolean;
  hold: boolean;
};
const NONE: Filters = { q: "", building: "", cats: [], vendor: "", person: "", priority: "", source: "", overdue: false, hold: false };
const KEY = "steward-board-filters";
const RANK = { urgent: 0, high: 1, normal: 2, low: 3 } as const;
const WAIT_DAYS = 4; // an unassigned job older than this is flagged

const selectClass =
  "rounded-lg border bg-white px-2.5 py-2 text-sm font-medium text-slate-700 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30";
const setClass = "border-brand bg-brand-soft text-brand-dark";
const chip = (on: boolean) =>
  `rounded-full border px-3 py-1.5 text-sm font-medium ${on ? "border-brand bg-brand-soft text-brand-dark" : "border-dashed border-slate-300 bg-white text-slate-600"}`;

function ago(days: number): string {
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;
}

export function Board({ data, today, admin }: { data: BoardData; today: string; admin: boolean }) {
  const [f, setF] = useState<Filters>(NONE);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<ColumnKey>("assign");
  const [moving, setMoving] = useState<Record<string, ColumnKey>>({});
  const [over, setOver] = useState<ColumnKey | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ card: BoardCard; to: ColumnKey } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const [busy, start] = useTransition();

  // Filters stay as they were left, on this device.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved && typeof saved === "object") setF({ ...NONE, ...saved, q: "" });
    } catch {}
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded) localStorage.setItem(KEY, JSON.stringify(f));
  }, [f, loaded]);

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((x) => ({ ...x, [k]: v }));
  const active = JSON.stringify({ ...f, q: "" }) !== JSON.stringify(NONE);

  const isOverdue = (c: BoardCard) => c.column !== "done" && c.dueDate !== null && c.dueDate < today;
  const isLate = (c: BoardCard, col: ColumnKey) =>
    col !== "done" && (isOverdue(c) || (col === "assign" && daysBetween(c.created, today) >= WAIT_DAYS));

  const shown = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return data.cards.filter(
      (c) =>
        (!f.building || c.buildingId === f.building) &&
        (!f.cats.length || (c.category !== null && f.cats.includes(c.category))) &&
        (!f.vendor || c.vendorId === f.vendor) &&
        (!f.person || (f.person === "none" ? !c.assignedToId && !c.vendorId : c.assignedToId === f.person)) &&
        (!f.priority || c.priority === f.priority) &&
        (!f.source || c.source === f.source) &&
        (!f.overdue || (c.column !== "done" && c.dueDate !== null && c.dueDate < today)) &&
        (!f.hold || c.onHold) &&
        (!q || c.title.toLowerCase().includes(q) || `#${c.number}` === q || String(c.number) === q),
    );
  }, [data.cards, f, today]);

  const columns = useMemo(() => {
    const by: Record<ColumnKey, BoardCard[]> = { approval: [], assign: [], scheduled: [], progress: [], done: [] };
    for (const c of shown) by[moving[c.id] ?? c.column].push(c);
    for (const k of Object.keys(by) as ColumnKey[]) {
      by[k].sort((a, b) =>
        k === "done"
          ? (b.completed ?? "").localeCompare(a.completed ?? "")
          : RANK[a.priority] - RANK[b.priority] || (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9") || b.number - a.number,
      );
    }
    return by;
  }, [shown, moving]);

  function move(card: BoardCard, to: ColumnKey, extra?: { assignedToId?: string; dueDate?: string }) {
    const from = moving[card.id] ?? card.column;
    if (from === to) return;
    setMessage(null);
    setMoving((m) => ({ ...m, [card.id]: to }));
    start(async () => {
      const r = await moveCard(card.id, to, extra);
      setMoving((m) => {
        const next = { ...m };
        delete next[card.id];
        return next;
      });
      if (r.needsPerson) setAsk({ card, to });
      else if (r.error) setMessage(`#${card.number}: ${r.error}`);
      else setAsk(null);
    });
  }

  const openCount = data.cards.filter((c) => c.column !== "done").length;
  const openShown = shown.filter((c) => c.column !== "done").length;

  return (
    <>
      <div className="no-print mb-4 flex flex-wrap items-center gap-3" data-filters>
        <input
          value={f.q}
          onChange={(e) => set("q", e.target.value)}
          placeholder="Search title or #number"
          aria-label="Search the board"
          className={`${inputClass} !w-64 !py-2`}
        />
        <details className="min-w-0 max-w-full">
          <summary className="cursor-pointer py-2 text-sm font-semibold text-brand">{active ? "Filters applied" : "Filters"}</summary>
          <div className="flex flex-wrap gap-2 py-2">
            <select aria-label="Building" value={f.building} onChange={(e) => set("building", e.target.value)} className={`${selectClass} ${f.building ? setClass : "border-slate-300"}`}>
              <option value="">Building: all</option>
              {data.buildings.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <details className="relative">
              <summary className={`${selectClass} cursor-pointer list-none ${f.cats.length ? setClass : "border-slate-300"}`} aria-label="Type of work">
                Type of work: {f.cats.length ? f.cats.join(", ") : "all"} <span className="text-slate-400">▾</span>
              </summary>
              <div className="absolute z-20 mt-1 max-h-72 w-56 overflow-auto rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
                {data.categories.length === 0 && <p className="px-1 text-sm text-slate-500">No work orders have a type yet.</p>}
                {data.categories.map((c) => (
                  <label key={c} className="flex items-center gap-2 rounded px-1 py-1 text-sm text-slate-700 hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={f.cats.includes(c)}
                      onChange={(e) => set("cats", e.target.checked ? [...f.cats, c] : f.cats.filter((x) => x !== c))}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    {c}
                  </label>
                ))}
              </div>
            </details>
            <select aria-label="Vendor" value={f.vendor} onChange={(e) => set("vendor", e.target.value)} className={`${selectClass} ${f.vendor ? setClass : "border-slate-300"}`}>
              <option value="">Vendor: all</option>
              {data.vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
            <select aria-label="Assigned to" value={f.person} onChange={(e) => set("person", e.target.value)} className={`${selectClass} ${f.person ? setClass : "border-slate-300"}`}>
              <option value="">Assigned to: anyone</option>
              <option value="none">Nobody yet</option>
              {data.team.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
            <select aria-label="Priority" value={f.priority} onChange={(e) => set("priority", e.target.value)} className={`${selectClass} ${f.priority ? setClass : "border-slate-300"}`}>
              <option value="">Priority: any</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
              ))}
            </select>
            <select aria-label="Source" value={f.source} onChange={(e) => set("source", e.target.value)} className={`${selectClass} ${f.source ? setClass : "border-slate-300"}`}>
              <option value="">Source: any</option>
              {Object.entries(SOURCE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <button type="button" aria-pressed={f.overdue} onClick={() => set("overdue", !f.overdue)} className={chip(f.overdue)}>
              Overdue only
            </button>
            <button type="button" aria-pressed={f.hold} onClick={() => set("hold", !f.hold)} className={chip(f.hold)}>
              On hold
            </button>
          </div>
        </details>
        {(active || f.q) && (
          <button type="button" onClick={() => setF(NONE)} className="text-sm font-semibold text-brand hover:underline">
            Clear filters
          </button>
        )}
      </div>

      {message && (
        <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {message}
        </p>
      )}

      {/* phone: one column at a time */}
      <div className="no-print mb-3 flex flex-wrap gap-1.5 lg:hidden" role="tablist" aria-label="Columns">
        {COLUMNS.map((c) => (
          <button
            key={c.key}
            type="button"
            role="tab"
            aria-selected={tab === c.key}
            onClick={() => setTab(c.key)}
            className={`whitespace-nowrap rounded-lg border px-3 py-2 text-sm font-semibold ${
              tab === c.key ? "border-brand bg-brand text-white" : "border-slate-300 bg-white text-slate-600"
            }`}
          >
            {c.short} {columns[c.key].length}
          </button>
        ))}
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-[repeat(5,minmax(12rem,1fr))] lg:overflow-x-auto" aria-busy={busy}>
        {COLUMNS.map((col) => {
          const cards = columns[col.key];
          const list = col.key === "done" && !showAllDone ? cards.slice(0, 5) : cards;
          const target = dragging !== null && over === col.key;
          return (
            <section
              key={col.key}
              data-column={col.key}
              aria-label={col.label}
              className={`rounded-xl p-2.5 ${tab === col.key ? "" : "hidden lg:block"} ${target ? "bg-brand-soft ring-2 ring-brand" : "bg-slate-200/70"}`}
              onDragOver={(e) => {
                if (dragging) {
                  e.preventDefault();
                  setOver(col.key);
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const card = data.cards.find((c) => c.id === dragging);
                setOver(null);
                setDragging(null);
                if (card) move(card, col.key);
              }}
            >
              <h2 className="flex items-center justify-between px-1 pb-2 text-[13px] font-bold text-slate-700">
                {col.label}
                <span className="rounded-full bg-white px-2 text-xs font-semibold text-slate-600">{cards.length}</span>
              </h2>
              {cards.length === 0 && <p className="px-1 pb-2 text-xs text-slate-500">Nothing here.</p>}
              {list.map((c) => {
                const late = isLate(c, col.key);
                const who = c.vendor ?? c.assignee;
                const when =
                  col.key === "done"
                    ? formatDate(c.completed)
                    : col.key === "approval"
                      ? ago(daysBetween(c.created, today))
                      : col.key === "assign"
                        ? c.dueDate
                          ? dueLabel(c.dueDate, today)
                          : `Waiting ${Math.max(0, daysBetween(c.created, today))} day${daysBetween(c.created, today) === 1 ? "" : "s"}`
                        : c.scheduledFor
                          ? formatSchedule(c.scheduledFor)
                          : c.dueDate
                            ? dueLabel(c.dueDate, today)
                            : "No date";
                return (
                  <article
                    key={c.id}
                    data-card={c.number}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", c.id);
                      e.dataTransfer.effectAllowed = "move";
                      setDragging(c.id);
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setOver(null);
                    }}
                    className={`mb-2 rounded-lg border bg-white p-2.5 shadow-sm lg:cursor-grab ${late ? "border-l-4 border-slate-200 border-l-red-700" : "border-slate-200"} ${
                      dragging === c.id || moving[c.id] ? "opacity-50" : ""
                    }`}
                  >
                    <Link href={`/work-orders/${c.id}`} draggable={false} className="block">
                      <div className="mb-0.5 flex justify-between gap-2 text-xs text-slate-500">
                        <span className="font-mono">#{c.number}</span>
                        <span className={late ? "font-semibold text-red-700" : ""}>{when}</span>
                      </div>
                      <p className="text-sm font-semibold leading-snug text-slate-900">{c.title}</p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        {c.place ?? "No location"}
                        {c.asset && (
                          <>
                            <br />
                            {c.asset}
                          </>
                        )}
                        <br />
                        {who ?? "Nobody assigned"}
                        {c.vendor && c.vendorStatus === "sent" && " · not confirmed"}
                        {c.vendor && c.vendorStatus === "declined" && " · declined"}
                        {c.vendor && c.vendorStatus === "completed" && col.key !== "done" && " · says it's finished"}
                        {col.key === "done" && c.cents !== null && ` · ${dollars(c.cents)}`}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {c.category && <Pill>{c.category}</Pill>}
                        {c.priority === "urgent" && <Pill tone="bg-red-100 text-red-800">Urgent</Pill>}
                        {c.priority === "high" && <Pill tone="bg-orange-100 text-orange-800">High</Pill>}
                        {c.onHold && <Pill tone="bg-amber-100 text-amber-800">On hold</Pill>}
                        {c.source !== "staff" && <Pill>{SOURCE_LABEL[c.source]}</Pill>}
                      </div>
                    </Link>
                    <select
                      aria-label={`Move #${c.number} to`}
                      value=""
                      onChange={(e) => e.target.value && move(c, e.target.value as ColumnKey)}
                      className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-semibold text-slate-700 lg:hidden"
                    >
                      <option value="">Move to…</option>
                      {COLUMNS.filter((x) => x.key !== col.key && x.key !== "approval" && (col.key !== "approval" || (admin && x.key === "assign"))).map((x) => (
                        <option key={x.key} value={x.key}>
                          {col.key === "approval" ? "Approve (To assign)" : x.short}
                        </option>
                      ))}
                    </select>
                  </article>
                );
              })}
              {col.key === "done" && cards.length > 5 && (
                <button type="button" onClick={() => setShowAllDone(!showAllDone)} className="w-full py-1 text-xs font-medium text-slate-600 hover:underline">
                  {showAllDone ? "Show fewer" : `Show ${cards.length - 5} more`}
                </button>
              )}
            </section>
          );
        })}
      </div>

      <p className="mt-4 text-xs text-slate-500" data-summary>
        Showing {openShown} of {openCount} open work orders{openShown !== openCount ? " (filtered)" : ""}. A red edge means overdue, or
        unassigned for {WAIT_DAYS} days or more. <span className="hidden lg:inline">Drag a card to move it; click to open it.</span>
      </p>

      {ask && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="Who is doing this?">
          <form
            className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              move(ask.card, ask.to, { assignedToId: String(fd.get("assignedToId") ?? ""), dueDate: String(fd.get("dueDate") ?? "") });
            }}
          >
            <h2 className="font-semibold text-slate-900">Who is doing #{ask.card.number}?</h2>
            <p className="mt-1 text-sm text-slate-600">A scheduled job needs someone on it. Pick a team member, or send it to a vendor.</p>
            <label className="mt-3 block text-sm font-medium text-slate-700">
              Team member
              <select name="assignedToId" required defaultValue="" className={`${inputClass} mt-1`}>
                <option value="" disabled>Choose…</option>
                {data.team.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </label>
            <label className="mt-3 block text-sm font-medium text-slate-700">
              Due date (optional)
              <input type="date" name="dueDate" defaultValue={ask.card.dueDate ?? ""} className={`${inputClass} mt-1`} />
            </label>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button className={buttonClass} disabled={busy}>Schedule</button>
              <button type="button" className={secondaryButtonClass} onClick={() => setAsk(null)}>Cancel</button>
              <Link href={`/work-orders/${ask.card.id}`} className="ml-auto text-sm font-semibold text-brand hover:underline">
                Send to a vendor
              </Link>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

function Pill({ children, tone = "bg-slate-100 text-slate-600" }: { children: React.ReactNode; tone?: string }) {
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{children}</span>;
}
