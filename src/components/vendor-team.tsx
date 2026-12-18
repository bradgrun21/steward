"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { removeTeamMember, saveTeamMember, sendToTeam, type TeamResult } from "@/app/actions/vendor-team";
import type { TeamKind, TeamMember } from "@/lib/vendor-team";
import { buttonClass, inputClass, secondaryButtonClass } from "./ui";

const show = (d: string) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;

function Pencil() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden>
      <path d="M13.6 2.9a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8l-9 9a2 2 0 0 1-.9.5l-3.4.9a.6.6 0 0 1-.7-.7l.9-3.4a2 2 0 0 1 .5-.9l9-9Zm-1 2.4L5.5 12.4a.5.5 0 0 0-.1.2l-.5 2 2-.5a.5.5 0 0 0 .2-.1l7.1-7.1-1.6-1.6Z" />
    </svg>
  );
}

type Draft = { first: string; last: string; phone: string; agreed: boolean };
const BLANK: Draft = { first: "", last: "", phone: "", agreed: false };

/**
 * At the top of every link a vendor gets: their saved people, a box to tick
 * for who should get this link, and a way to add, change or remove someone.
 */
export function VendorTeam({ kind, token, team, what }: { kind: TeamKind; token: string; team: TeamMember[]; what: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | "new" | null>(team.length ? null : "new");
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [note, setNote] = useState<TeamResult | null>(null);
  const chosen = picked.filter((id) => team.some((m) => m.id === id));

  const run = (work: () => Promise<TeamResult>, after?: (r: TeamResult) => void) =>
    start(async () => {
      const r = await work();
      setNote(r);
      if (!r.error) after?.(r);
      router.refresh();
    });

  const open = (m: TeamMember | null) => {
    setNote(null);
    setDraft(m ? { first: m.first, last: m.last, phone: show(m.phone), agreed: false } : BLANK);
    setEditing(m ? m.id : "new");
  };

  const form = (m: TeamMember | null) => {
    const moved = !!m && draft.phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "") !== m.phone;
    return (
      <form
        data-team-form={m ? "edit" : "new"}
        className="space-y-3 rounded-lg bg-slate-50 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => saveTeamMember(kind, token, m?.id ?? null, draft),
            (r) => {
              // someone just added is ticked, ready to send
              if (!m && r.id) setPicked((p) => [...p, r.id!]);
              setEditing(null);
              setDraft(BLANK);
            },
          );
        }}
      >
        <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
          <label className="block text-sm font-medium text-slate-700">
            First name
            <input value={draft.first} onChange={(e) => setDraft({ ...draft, first: e.target.value })} name="first" maxLength={40} required autoComplete="off" className={`${inputClass} mt-1`} />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            Last name
            <input value={draft.last} onChange={(e) => setDraft({ ...draft, last: e.target.value })} name="last" maxLength={40} required autoComplete="off" className={`${inputClass} mt-1`} />
          </label>
        </div>
        <label className="block text-sm font-medium text-slate-700">
          Mobile number
          <input value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} name="phone" type="tel" inputMode="tel" required autoComplete="off" placeholder="(956) 555-0100" className={`${inputClass} mt-1`} />
        </label>
        {(!m || moved) && (
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" name="agreed" checked={draft.agreed} onChange={(e) => setDraft({ ...draft, agreed: e.target.checked })} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
            <span>They agreed to get texts about this work. Message and data rates may apply; they can reply STOP at any time.</span>
          </label>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" disabled={busy} className={secondaryButtonClass}>
            {m ? "Save" : "Save person"}
          </button>
          {(m || team.length > 0) && (
            <button type="button" onClick={() => { setNote(null); setEditing(null); }} className="px-2 text-sm font-medium text-slate-600 hover:text-slate-900">
              Cancel
            </button>
          )}
          {m && (
            <button
              type="button"
              data-team-remove
              disabled={busy}
              onClick={() => {
                if (!window.confirm(`Remove ${m.first} ${m.last} from your people?`)) return;
                run(
                  () => removeTeamMember(kind, token, m.id),
                  () => setEditing(null),
                );
              }}
              className="ml-auto px-2 text-sm font-medium text-red-700 hover:text-red-900"
            >
              Remove
            </button>
          )}
        </div>
      </form>
    );
  };

  return (
    <section data-team className="no-print mt-5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm print:hidden">
      <h2 className="font-semibold text-slate-900">Send this to your team</h2>
      <p className="mt-1 text-sm text-slate-600">
        {team.length ? `Tick who should get ${what} by text. Your people are saved for next time.` : `Add the people who need ${what}. They are saved, so next time you just tick a box.`}
      </p>

      {team.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100" data-team-list>
          {team.map((m) =>
            editing === m.id ? (
              <li key={m.id} className="py-2">
                {form(m)}
              </li>
            ) : (
              <li key={m.id} className="flex items-center gap-2 py-1" data-team-member={`${m.first} ${m.last}`}>
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2">
                  <input
                    type="checkbox"
                    checked={chosen.includes(m.id)}
                    onChange={(e) => setPicked((p) => (e.target.checked ? [...p, m.id] : p.filter((id) => id !== m.id)))}
                    className="h-5 w-5 shrink-0 rounded border-slate-300"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900">
                      {m.first} {m.last}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {show(m.phone)}
                      {m.has && <span className="font-semibold text-emerald-700"> · has this job</span>}
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  data-team-edit
                  onClick={() => open(m)}
                  aria-label={`Change or remove ${m.first} ${m.last}`}
                  title="Change or remove"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <Pencil />
                </button>
              </li>
            ),
          )}
        </ul>
      )}

      {editing === "new" ? (
        <div className="mt-3">{form(null)}</div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-team-send
            disabled={busy || chosen.length === 0}
            onClick={() => run(() => sendToTeam(kind, token, chosen), () => setPicked([]))}
            className={`${buttonClass} disabled:opacity-50`}
          >
            {busy ? "Working…" : chosen.length ? `Text it to ${chosen.length} ${chosen.length === 1 ? "person" : "people"}` : "Text it"}
          </button>
          <button type="button" data-team-add onClick={() => open(null)} className={secondaryButtonClass}>
            Add a person
          </button>
        </div>
      )}

      {note?.error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {note.error}
        </p>
      )}
      {note?.ok && (
        <p role="status" className="mt-3 text-sm font-medium text-emerald-700">
          {note.ok}
        </p>
      )}
    </section>
  );
}
