"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icon";
import { GroupSummary } from "@/components/nested-list";
import { createProject } from "@/app/actions/projects";
import { ActionForm, Submit } from "@/components/action-form";
import { buttonClass, Empty, Field, inputClass } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { dollars } from "@/lib/money";
import { PROJECT_STATUS, type ProjectStatus } from "@/lib/project-math";

export function NewProject({ places }: { places: { id: string; label: string }[] }) {
  const [start, setStart] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    // Support the global Create menu and existing links to the old inline form.
    const openFromLink = () => {
      if (window.location.hash !== "#new-project") return;
      dialog.current?.showModal();
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    };
    openFromLink();
    window.addEventListener("hashchange", openFromLink);
    return () => window.removeEventListener("hashchange", openFromLink);
  }, []);
  return <div className="no-print shrink-0">
    <button type="button" aria-haspopup="dialog" aria-label="Add project" className={buttonClass + " px-3!"}
      onClick={() => dialog.current?.showModal()}>
      <Icon name="plus" className="size-[18px]" /><span>Add<span className="max-[359px]:hidden"> project</span></span>
    </button>
    <dialog data-new-project ref={dialog} aria-labelledby="new-project" className="st-dialog">
      <div className="sticky top-0 z-10 mb-2 flex items-center justify-between bg-white px-5 pt-4 pb-2">
        <h2 id="new-project" className="text-xl font-semibold tracking-tight">Start a project</h2>
        <button type="button" aria-label="Close" className="grid size-11 place-items-center rounded-full bg-slate-50"
          onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </div>
      <ActionForm action={createProject} className="space-y-4 px-5 pb-6">
        <Field label="Name">
          <input name="name" required maxLength={120} placeholder="e.g. Nursery remodel" className={inputClass} />
        </Field>
        <Field label="Building or area">
          <select name="locationId" defaultValue="" className={inputClass}>
            <option value="">Not set</option>
            {places.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </Field>
        <div className="grid gap-3 min-[390px]:grid-cols-2">
          <Field label="Start" className="min-w-0">
            <input name="startDate" type="date" value={start} onChange={e => setStart(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Finish by" className="min-w-0">
            <input name="targetDate" type="date" min={start || undefined} className={inputClass} />
          </Field>
        </div>
        <Submit className="w-full">Start project</Submit>
      </ActionForm>
    </dialog>
  </div>;
}

type Row = {
  id: string; name: string; status: ProjectStatus; location: string | null; locationId: string | null;
  startDate: string | null; targetDate: string | null; initial: number; actual: number; files: number;
};
const icons = { active: "board", planning: "calendar", on_hold: "clock", done: "check" } as const;
type Group = { title: string; icon: IconName; items: Row[] };

function groupsFor(rows: Row[], byLocation: boolean) {
  // Keep the server's status order and group locations by identity, even when names match.
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const key = byLocation ? row.locationId ?? "" : row.status;
    if (!groups.has(key)) groups.set(key, {
      title: byLocation ? row.location ?? "No location set" : PROJECT_STATUS[row.status],
      icon: byLocation ? "buildings" : icons[row.status], items: [],
    });
    groups.get(key)!.items.push(row);
  }
  const entries = Array.from(groups);
  return byLocation ? entries.sort(([a, x], [b, y]) => !a ? 1 : !b ? -1 : x.title.localeCompare(y.title)) : entries;
}

function ProjectLink({ row, showLocation, showStatus }: { row: Row; showLocation: boolean; showStatus: boolean }) {
  const { id, name, location, startDate, targetDate, initial, actual, files, status } = row;
  const details = [
    showStatus && PROJECT_STATUS[status], showLocation && location,
    startDate && targetDate ? `${formatDate(startDate)} – ${formatDate(targetDate)}`
      : targetDate ? `Due ${formatDate(targetDate)}` : startDate && `Starts ${formatDate(startDate)}`,
    files > 0 && `${files} file${files === 1 ? "" : "s"}`,
  ].filter(Boolean).join(" · ");
  const left = initial - actual;
  const over = left < 0;
  return <Link href={`/projects/${id}`} prefetch={false} data-project={name}
    className="flex min-h-16 items-center gap-2 px-4 py-3.5 wrap-anywhere hover:bg-slate-50 focus-visible:outline-offset-[-3px] sm:gap-5 sm:px-6">
    <div className="grid min-w-0 flex-1 items-center gap-2 md:grid-cols-[minmax(0,1fr)_minmax(16rem,35%)] md:gap-6">
      <div className="min-w-0">
        <h2 className="font-semibold tracking-tight text-slate-900">{name}</h2>
        {details && <p className="mt-0.5 text-[.84rem] text-slate-600">{details}</p>}
      </div>
      {(initial > 0 || actual > 0) && <div className="min-w-0">
        <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5 text-[.81rem] text-slate-600 tabular-nums">
          <span><strong className="font-semibold text-slate-800">{dollars(actual)}</strong> of {dollars(initial)}</span>
          <span className={over ? "font-semibold text-red-700" : "font-medium text-brand"}>{dollars(Math.abs(left))} {over ? "over" : "left"}</span>
        </div>
        {initial > 0 && <div aria-hidden className="mt-1.5 h-1.5 rounded-full bg-slate-100">
          <div className={`h-full rounded-full ${over ? "bg-red-500" : "bg-emerald-600"}`} style={{ width: Math.min(actual / initial * 100, 100) + "%" }} />
        </div>}
      </div>}
    </div>
    <Icon name="down" className="size-4 -rotate-90 text-slate-500" />
  </Link>;
}

export function ProjectDirectory({ rows }: { rows: Row[] }) {
  const [search, setSearch] = useState("");
  const [list, setList] = useState(false);
  const [byLocation, setByLocation] = useState(false);
  if (!rows.length) return <Empty title="No projects yet">Choose Add project to start planning.</Empty>;

  const term = search.trim().toLowerCase();
  const matches = rows.filter(row => [row.name, row.location, PROJECT_STATUS[row.status]].join(" ").toLowerCase().includes(term));
  const groups = groupsFor(matches, byLocation);
  const links = (items: Row[]) => items.map(row =>
    <ProjectLink key={row.id} row={row} showLocation={list || !byLocation} showStatus={list || byLocation} />);
  return <div data-projects>
    <label className="st-search no-print min-h-12! rounded-xl!">
      <Icon name="search" />
      <input aria-label="Search projects" type="search" placeholder="Search projects or locations" value={search}
        onChange={e => setSearch(e.target.value)} />
    </label>
    <div className="no-print my-3 flex flex-wrap items-center justify-between gap-1 sm:mt-4">
      <div role="group" aria-label="Project view" className="flex rounded-xl bg-[#e6eeeb] p-1">
        {(["Groups", "List"] as const).map(label =>
          <button type="button" key={label} aria-pressed={list === (label === "List")} onClick={() => setList(label === "List")}
            className="flex min-h-10 items-center gap-1.5 rounded-[.65rem] px-2.5 text-sm font-semibold text-slate-600 aria-pressed:bg-white aria-pressed:text-brand aria-pressed:shadow-sm sm:px-4">
            <Icon name={label === "Groups" ? "more" : "list"} className="size-4" />{label}
          </button>)}
      </div>
      {!list && <label className="relative flex min-h-11 cursor-pointer items-center gap-1 rounded-lg px-1 text-sm font-semibold text-brand focus-within:ring-2">
        {byLocation ? "By location" : "By status"}
        <Icon name="down" className="size-4" />
        <select aria-label="Group projects by" className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          value={byLocation ? "location" : "status"} onChange={e => setByLocation(e.target.value === "location")}>
          <option value="status">By status</option>
          <option value="location">By location</option>
        </select>
      </label>}
    </div>
    <span role="status" className="sr-only">{matches.length} projects</span>
    {!matches.length ? <Empty title="No matching projects">
      <button type="button" className="st-link min-h-11" onClick={() => setSearch("")}>Clear search</button>
    </Empty> : list ? <div className="st-tree divide-y divide-slate-100">{links(matches)}</div> :
      <div className="st-tree" key={`${byLocation}-${!!term}`}>
        {groups.map(([key, group], index) => {
          const { title, icon, items } = group;
          const locations = new Set(items.map(i => i.locationId));
          const open = items.filter(i => i.status !== "done").length;
          const summary = byLocation ? open ? `${open} open` : "All finished" :
            locations.size > 1 ? `${locations.size} locations` : items[0].location ?? "No location set";
          return <details className="st-branch" key={key} open={!!term || (index === 0 && (!byLocation || groups.length === 1))}>
            <GroupSummary icon={icon} title={title} count={items.length} summary={summary} />
            <div className="st-contents divide-y divide-slate-100">{links(items)}</div>
          </details>;
        })}
      </div>}
  </div>;
}
