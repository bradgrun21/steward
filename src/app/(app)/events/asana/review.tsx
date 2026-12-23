"use client";
import { Requester } from "@/components/requester";
import { useState } from "react";
import { suggestAsana } from "@/app/actions/asana";
import { labels, type Kind } from "@/lib/asana-routing";
import { Field, inputClass } from "@/components/ui";
import { Submit } from "@/components/action-form";
import { EventType } from "@/components/event-type";
import { Picker } from "./picker";
import type { Option } from "../scope";

type Draft = { kind: Kind; title: string; notes: string };
export function Review({
  initial,
  stamp,
  item,
  ai,
  due,
  options,
  event,
  category,
  after,
  linked,
  team,
  rooms,
}: {
  initial: Draft;
  stamp: string;
  item: string;
  ai: boolean;
  due: string | null;
  options: Option[];
  event: string;
  category: string | null;
  after: boolean;
  linked: string | null;
  team: { name: string; id: string }[];
  rooms: { label: string; id: string; parentId: string | null }[];
}) {
  const [draft, set] = useState(initial);
  const [result, suggest] = useState<(Draft & { reason: string }) | null>(null);
  const [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const { kind, title, notes } = draft;
  const pm = kind === "maintenance" || kind === "inspection";
  const walk = kind === "walkthrough";
  const action = linked
    ? "update event link"
    : kind === "event"
      ? "link event task"
      : pm
        ? "create recurring schedule"
        : walk
          ? "start walkthrough"
          : "create work order";
  return (
    <>
      <input type="hidden" name="version" value={stamp} />
      {linked ? (
        <>
          <input type="hidden" name="relink" value="yes" />
          <input type="hidden" name="linked" value={linked} />
          <input name="kind" type="hidden" value="event" />
        </>
      ) : (
        <>
          <p className="text-sm text-slate-600">
            Suggested · {labels[initial.kind]}. Only approved fields go to your team.
          </p>
          {ai && (
            <div className="rounded-xl bg-slate-50 p-3 text-sm">
              <button
                type="button"
                className="st-link"
                disabled={busy}
                onClick={async () => {
                  wait(true);
                  fail(false);
                  try {
                    const r = await suggestAsana(item, stamp);
                    suggest(r);
                    fail(!r);
                  } catch {
                    fail(true);
                  } finally {
                    wait(false);
                  }
                }}
              >
                {busy ? "Reviewing…" : "Ask Steward AI for a draft"}
              </button>
              <p className="text-xs">Uses the original title, description and project names.</p>
              {error && <p role="alert">AI unavailable. You can still review manually.</p>}
              {result && (
                <div className="space-y-2 py-2 wrap-anywhere">
                  <b>
                    {labels[result.kind]} · {result.title}
                  </b>
                  <p>{result.reason}</p>
                  <p className="whitespace-pre-wrap">{result.notes}</p>
                  <button
                    type="button"
                    className="st-link"
                    onClick={() => {
                      set(result);
                      suggest(null);
                    }}
                  >
                    Replace draft with suggestion
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-3 text-sm">
            <button type="button" className="st-link" onClick={() => set({ ...draft, kind: "order" })}>
              Convert to work order
            </button>
            <button type="button" className="st-link" onClick={() => set({ ...draft, kind: "event" })}>
              Link to event
            </button>
          </div>
          <Field label="Classification">
            <select
              name="kind"
              className={inputClass}
              value={kind}
              onChange={(e) => set({ ...draft, kind: e.target.value as Kind })}
            >
              {Object.entries(labels).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Title">
            <input
              name="title"
              required
              className={inputClass}
              value={title}
              maxLength={200}
              onChange={(e) => set({ ...draft, title: e.target.value })}
            />
          </Field>
          {!walk && (
            <Field label="Details for staff">
              <textarea
                name="notes"
                rows={4}
                className={inputClass}
                value={notes}
                maxLength={12000}
                onChange={(e) => set({ ...draft, notes: e.target.value })}
              />
            </Field>
          )}
        </>
      )}
      {kind === "event" ? (
        <>
          <Picker task options={options} initial={event} />
          <EventType initial={category} after={after} />
        </>
      ) : (
        <Field label={walk ? "Building" : "Location"}>
          <select name="location" className={inputClass}>
            <option value="">No location</option>
            {rooms
              .filter((r) => !walk || !r.parentId)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
          </select>
        </Field>
      )}
      {!walk && !linked && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Assign to">
            <select name="owner" className={inputClass}>
              <option value="">Unassigned</option>
              {team.map((m) => (
                <option value={m.id} key={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={pm ? "First due date" : "Due date"}>
            <input type="date" name="due" defaultValue={due ?? ""} required={pm} className={inputClass} />
          </Field>
        </div>
      )}
      {kind === "order" && (
        <Field label="Priority">
          <select name="priority" className={inputClass} defaultValue="normal">
            {["low", "normal", "high", "urgent"].map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
      )}
      {kind === "order" && <Requester />}
      {pm && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Repeat every">
              <input className={inputClass} required type="number" min="1" max="1000" name="interval" />
            </Field>
            <Field label="Unit">
              <select name="unit" className={inputClass} defaultValue="month">
                {["day", "week", "month", "year"].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <label className="block text-sm">
            <input type="checkbox" name="report" /> Require a report before closing
          </label>
          <p className="text-sm">
            Steward will open work orders on due dates. For a one-time visit, choose Work order.
          </p>
        </>
      )}
      <p className="text-xs text-slate-600">Asana stays unchanged. Comments stay private.</p>
      <Submit
        name="approved"
        value="yes"
        confirm={"Approve this " + labels[kind].toLowerCase() + " and " + action + " in Steward?"}
      >
        Approve &amp; {action}
      </Submit>
    </>
  );
}
