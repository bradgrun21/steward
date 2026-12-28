"use client";

import { useState } from "react";
import { Icon } from "@/components/icon";
import { buttonClass } from "@/components/ui";
import type { ThreadView } from "@/lib/inbox-draft";
import { contactsForDraft, linkContacts } from "./draft-actions";

export function displayPhone(phone: string) {
  return phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");
}

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter(x => x !== id) : [...list, id];
}

type Directory = NonNullable<Awaited<ReturnType<typeof contactsForDraft>>>;

export function ManageContacts({ directory, job, phone, back, saved }: {
  directory: Directory;
  job: ThreadView;
  phone: string;
  back: () => void;
  saved: () => Promise<void>;
}) {
  const [scope, setScope] = useState<"all" | "site">(job.siteId ? "site" : "all");
  const [ids, setIds] = useState(directory[scope].users);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const group = directory[scope];
  const changed = ids.length !== group.users.length || ids.some(id => !group.users.includes(id));
  async function save() {
    setSaving(true);
    try {
      const result = await linkContacts({ id: job.id, phone }, {
        users: ids, revision: group.revision, siteId: scope === "site" ? job.siteId : null,
      });
      if (result.error) setError(result.error);
      else await saved();
    } catch {
      setError("Couldn’t confirm the changes. Reopen contacts to check.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <fieldset disabled={saving} className="space-y-3">
      <div className="flex items-center justify-between">
        <strong>Manage contacts</strong>
        <button type="button" className="dr-link" onClick={back}>Cancel</button>
      </div>
      <label className="block text-sm font-semibold">
        Show these contacts for
        <select className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-2 text-base"
          value={scope} disabled={changed} onChange={e => {
            const s = e.target.value === "all" ? "all" : "site";
            setScope(s);
            setIds(directory[s].users);
          }}>
          {job.siteId && <option value="site">{job.location.split(" / ")[0]} only</option>}
          <option value="all">All locations · {job.org}</option>
        </select>
      </label>
      <p className="text-sm text-slate-600">Choose who appears in Facilities for these jobs. You still choose recipients for each text.</p>
      <div className="dr-people">
        {directory.people.map(p => (
          <label key={p.id}>
            <input type="checkbox" checked={ids.includes(p.id)} onChange={() => setIds(toggle(ids, p.id))} />
            <span>{p.name}<small>{displayPhone(p.phone)}</small></span>
          </label>
        ))}
      </div>
      <p className="text-xs text-slate-600">Only active accounts with permission to receive job texts appear here.</p>
      {error && <p className="dr-warning" role="alert">{error}</p>}
      <button type="button" disabled={!changed} onClick={save} className={buttonClass + " w-full"}>Save contacts</button>
    </fieldset>
  );
}

export function Recipients({ job, selected, choose, manage }: {
  job: ThreadView; selected: string[]; choose: (ids: string[]) => void; manage: () => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-1">
        <strong className="text-sm">To{selected.length ? " · " + selected.length : ""}</strong>
        <button type="button" onClick={manage} className="dr-link">
          <Icon name="settings" className="size-4" /> Manage contacts
        </button>
      </div>
      {job.facilities.length ? (
        <div className="dr-people">
          {job.facilities.map(r => (
            <label key={r.id}>
              <input type="checkbox" checked={selected.includes(r.id)}
                disabled={!selected.includes(r.id) && selected.length >= 10}
                onChange={() => choose(toggle(selected, r.id))} />
              <span>{r.name}<small>{r.label || "Reporter"} · {displayPhone(r.recipient)}</small></span>
            </label>
          ))}
        </div>
      ) : <p className="text-sm text-slate-600">No contacts linked yet. Use Manage contacts to add people who opted in to texts.</p>}
      {selected.length >= 2 && <p className="mt-2 text-xs text-slate-600">
        {selected.length === 10 ? "10 recipients selected, the most per send." : "Each person gets a separate text."}
      </p>}
    </div>
  );
}
