"use client";
import { useState } from "react";
import Link from "next/link";
import { asanaPeople } from "@/app/actions/asana";
import { inputClass, Field } from "@/components/ui";
import { formatDate, addDays } from "@/lib/dates";
import { labels, type Kind } from "@/lib/asana-routing";

type Person = { gid: string; name: string };
export function People({ assignees, collaborators }: { assignees: string[]; collaborators: string[] }) {
  const [directory, set] = useState<Person[]>([]);
  const [state, status] = useState("");
  const [chosen, pick] = useState({ assignee: assignees, collaborator: collaborators });
  async function load() {
    if (state === "Loading…" || directory.length) return;
    status("Loading…");
    try {
      const rows = await asanaPeople();
      set(rows || []);
      status(rows?.length ? "" : "Directory unavailable. Enter a numeric ID.");
    } catch {
      status("Could not load people. Enter an ID.");
    }
  }
  return (
    <>
      <input type="hidden" name="peopleRules" value="1" />
      <p className="text-sm">
        Import open tasks matching <b>any</b> project, assignee or collaborator below. Only tasks your account can
        access are included.
      </p>
      {!directory.length && (
        <button type="button" className="st-link text-sm" onClick={load}>
          Load Asana names
        </button>
      )}
      <span role="status" className="text-xs">
        {state}
      </span>
      {(["assignee", "collaborator"] as const).map((key) => (
        <div key={key}>
          <Field
            label={key === "assignee" ? "Assigned to" : "Collaborators"}
            hint={key === "collaborator" ? "Requires Asana advanced search." : undefined}
          >
            <PersonSearch
              directory={directory}
              load={load}
              add={(gid) => pick({ ...chosen, [key]: [...new Set([...chosen[key], gid])] })}
            />
          </Field>
          <div className="flex flex-wrap gap-1">
            {chosen[key].map((gid) => (
              <span key={gid} className="mt-1 rounded-lg bg-teal-50 p-2 text-sm wrap-anywhere">
                <input type="hidden" name={key} value={gid} />
                {directory.find((p) => p.gid === gid)?.name || gid}{" "}
                <button
                  type="button"
                  aria-label={"Remove " + gid}
                  onClick={() => pick({ ...chosen, [key]: chosen[key].filter((x) => x !== gid) })}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
function PersonSearch({
  directory,
  load,
  add,
}: {
  directory: Person[];
  load: () => void;
  add: (gid: string) => void;
}) {
  const [q, set] = useState("");
  const rows = directory.filter(
    (p) => p.name.toLowerCase().includes(q.trim().toLowerCase()) || p.gid === q.trim(),
  );
  function choose(id: string) {
    add(id);
    set("");
  }
  return (
    <div>
      <input
        className={inputClass}
        type="search"
        placeholder="Search name or ID"
        value={q}
        onFocus={load}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (rows.length === 1) choose(rows[0].gid);
          }
        }}
      />
      {q.trim() && (
        <div className="max-h-48 overflow-y-auto">
          {rows.slice(0, 20).map((p) => (
            <button
              className="block p-2 text-left text-sm st-link wrap-anywhere"
              key={p.gid}
              type="button"
              onClick={() => choose(p.gid)}
            >
              {p.name} · {p.gid}
            </button>
          ))}
          {!rows.length &&
            (/^\d{1,32}$/.test(q.trim()) ? (
              <button type="button" className="st-link" onClick={() => choose(q.trim())}>
                Add {q}
              </button>
            ) : (
              <p className="text-xs">No matches</p>
            ))}
          <input type="hidden" name="pendingPerson" value={q.trim()} />
        </div>
      )}
    </div>
  );
}

type Row = {
  id: string;
  title: string;
  due: string | null;
  assignee: string;
  projects: string[];
  kind: Kind;
  linked: boolean;
  plan: string;
  different: boolean;
};
export function Inbox({
  rows,
  target,
  today,
  incoming,
}: {
  rows: Row[];
  target: string;
  today: string;
  incoming: boolean;
}) {
  const [term, search] = useState(""),
    [person, assign] = useState(""),
    [project, select] = useState(""),
    [sort, order] = useState("due"),
    [date, range] = useState(incoming ? "recent" : "all"),
    [kind, filter] = useState("");
  const cutoff = addDays(today, -30);
  const visible = rows.filter(
    (r) =>
      (!term ||
        [r.title, r.assignee, r.plan, ...r.projects]
          .join(" ")
          .toLowerCase()
          .includes(term.trim().toLowerCase())) &&
      (!person || r.assignee === person) &&
      (!project || (r.projects.length ? r.projects : ["No project"]).includes(project)) &&
      (!kind || r.kind === kind) &&
      (date === "all" ||
        (date === "recent"
          ? !r.due || r.due >= cutoff
          : date === "none"
            ? !r.due
            : date === "late"
              ? r.due && r.due < today
              : r.due && r.due >= today && r.due <= addDays(today, 6))),
  );
  if (sort !== "sync")
    visible.sort((a, b) =>
      sort === "title" ? a.title.localeCompare(b.title) : (a.due || "z").localeCompare(b.due || "z"),
    );
  const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort();
  return (
    <div className="space-y-3">
      <input
        type="search"
        aria-label="Search Asana inbox"
        className={inputClass}
        placeholder="Search tasks, people or projects"
        value={term}
        onChange={(e) => search(e.target.value)}
      />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <select
          className={inputClass}
          aria-label="Due date filter"
          value={date}
          onChange={(e) => range(e.target.value)}
        >
          <option value="recent">Hide over 30 days late</option>
          <option value="all">All dates</option>
          <option value="soon">Next 7 days</option>
          <option value="late">Overdue</option>
          <option value="none">No due date</option>
        </select>
        <select
          className={inputClass}
          aria-label="Projects"
          value={project}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">All projects</option>
          {unique(rows.flatMap((r) => (r.projects.length ? r.projects : ["No project"]))).map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select
          className={inputClass}
          aria-label="Assignees"
          value={person}
          onChange={(e) => assign(e.target.value)}
        >
          <option value="">All assignees</option>
          {unique(rows.map((r) => r.assignee)).map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select
          className={inputClass}
          aria-label="Classification filter"
          value={kind}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">All types</option>
          {Object.entries(labels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          className={inputClass}
          aria-label="Sort tasks"
          value={sort}
          onChange={(e) => order(e.target.value)}
        >
          <option value="due">Due date ↑</option>
          <option value="title">Title A–Z</option>
          <option value="sync">Last synced</option>
        </select>
      </div>
      <p className="text-xs text-slate-600">
        {visible.length} of {rows.length} · {incoming ? "Suggestions need your approval." : ""}{" "}
        {visible.length < rows.length && (
          <button
            type="button"
            className="st-link"
            onClick={() => {
              search("");
              range("all");
              select("");
              assign("");
              filter("");
            }}
          >
            Show all
          </button>
        )}
      </p>
      <div className="st-tree">
        {!visible.length && <p className="p-4 text-sm">No tasks to show.</p>}
        {visible.map((r) => (
          <Link
            key={r.id}
            className="st-leaf border-b border-slate-100"
            href={"/events/asana?item=" + r.id + target}
          >
            <span className="min-w-0 flex-1 font-semibold wrap-anywhere">
              {r.title}
              <small className="block font-normal text-slate-600">
                {[
                  r.due && formatDate(r.due),
                  r.assignee,
                  r.plan || r.projects.join(", ") || "No project",
                  r.different ? "Status differs" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <small className="block text-teal-800">
                {r.linked ? "" : "Suggested · "}
                {labels[r.kind]}
              </small>
            </span>
            ›
          </Link>
        ))}
      </div>
    </div>
  );
}
