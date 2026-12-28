"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Icon } from "@/components/icon";
import { buttonClass } from "@/components/ui";
import type { ThreadView } from "@/lib/inbox-draft";
import type { Draft } from "@/lib/owner-operations";
import { contactsForDraft, tailorDraft, updateDraft } from "./draft-actions";
import { displayPhone, ManageContacts, Recipients } from "./draft-people";

export type Apply = (command: Parameters<typeof updateDraft>[2]) => Promise<void>;
type Mode = "vendor" | "forward" | "facilities";

type Suggested = Exclude<Mode, "forward">;
type Requests = Partial<Record<Suggested, ReturnType<typeof tailorDraft>>>;

function Wording({ job, phone, mode, requests, replace }: {
  job: ThreadView; phone: string; mode: Suggested; requests: RefObject<Requests>; replace: (s: string) => void;
}) {
  const [state, setState] = useState("Drafting with AI…");
  useEffect(() => {
    let active = true;
    const request = requests.current[mode] ??= tailorDraft({ id: job.id, phone }, job.stamp, mode);
    request.then(result => {
      if (!active) return;
      if (result.message) {
        replace(result.message);
        setState("AI draft");
      } else setState("Suggested reply");
    }).catch(() => { if (active) setState("Suggested reply"); });
    return () => { active = false; };
  }, [job.id, job.stamp, phone, mode, requests, replace]);
  return <span aria-live="polite">{state}</span>;
}

export function Editor({ job, phone, apply, refresh, cancelEdit }: {
  job: ThreadView; phone: string; apply: Apply; refresh: () => Promise<void>; cancelEdit: () => void;
}) {
  const d = job.draft;
  const fromVendor = !!job.vendor;
  const [replying, setReplying] = useState(d ? d.route.role === "vendor" : fromVendor);
  const [original, setOriginal] = useState(Boolean(job.forward && d?.route.role !== "facilities"));
  const mode = replying ? "vendor" : original ? "forward" : "facilities";
  const [people, setPeople] = useState<string[]>(d?.route.role === "facilities"
    ? [d.route, ...(d.additional ?? [])].map(r => r.id) : []);
  const [directory, setDirectory] = useState<Awaited<ReturnType<typeof contactsForDraft>>>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState("");
  const [texts, setTexts] = useState({
    vendor: d?.route.role === "vendor" ? d.body : job.vendorMessage,
    facilities: d?.route.role === "facilities" ? d.body : job.facilityMessage,
    forward: job.forward,
  });
  const [edited, setEdited] = useState<Partial<Record<Mode, boolean>>>({});
  const field = useRef<HTMLTextAreaElement>(null);
  const requests = useRef<Requests>({});
  const selected = job.facilities.filter(r => people.includes(r.id));
  const recipients = replying ? (job.vendor ? [job.vendor] : []) : selected;
  const value = texts[mode];
  function change(text: string) {
    setTexts({ ...texts, [mode]: text });
    setEdited({ ...edited, [mode]: true });
  }
  // Never let a late AI response replace an edit, a forward, or a different recipient's text.
  const [replace] = useState(() => ({
    vendor: (s: string) => setTexts(prev => ({ ...prev, vendor: s })),
    facilities: (s: string) => setTexts(prev => ({ ...prev, facilities: s })),
  }));
  async function manage() {
    setLoading(true);
    setProblem("");
    try {
      const list = await contactsForDraft({ id: job.id, phone });
      if (list) setDirectory(list);
      else setProblem("Contacts changed. Reopen this draft.");
    } catch {
      setProblem("Couldn’t load contacts. Try again.");
    } finally {
      setLoading(false);
    }
  }
  function preview() {
    const [first, ...more] = recipients.map(r => ({ routeId: r.id, recipient: r.recipient }));
    if (!first || !value.trim()) return;
    void apply({
      mode: "preview", role: replying ? "vendor" : "facilities", stamp: job.stamp, ...first,
      ...(more.length ? { additional: more } : {}), body: value, subject: "",
    });
  }
  if (directory) return (
    <ManageContacts job={job} phone={phone} directory={directory} back={() => setDirectory(null)}
      saved={async () => { await refresh(); setDirectory(null); }} />
  );
  return (
    <div className="space-y-3">
      {fromVendor && (
        <div className="dr-switch" role="group" aria-label="Message destination">
          <button type="button" aria-pressed={replying} onClick={() => setReplying(true)}>
            <Icon name="chat" className="size-4" /> Reply
          </button>
          <button type="button" aria-pressed={!replying} onClick={() => setReplying(false)}>
            <Icon name="vendors" className="size-4" /> {job.forward ? "Forward to Facilities" : "Facilities"}
          </button>
        </div>
      )}
      {replying && job.vendor ? (
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="text-slate-600">To</span><strong>{job.vendor.name}</strong>
          <span className="text-slate-600">{displayPhone(job.vendor.recipient)}</span>
        </p>
      ) : (
        <>
          {!fromVendor && <p className="text-sm font-semibold">{job.forward ? "Forward to Facilities" : "Facilities"}</p>}
          {job.hold && <p className="dr-warning">Vendor contact is on hold. You can still update Facilities.</p>}
          <Recipients job={job} selected={selected.map(r => r.id)} choose={setPeople} manage={manage} />
          {loading && <p role="status">Loading contacts…</p>}
          {problem && <p className="dr-warning" role="alert">{problem}</p>}
        </>
      )}
      <div>
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-2 text-sm font-semibold">
          {mode === "forward" ? <span>{edited.forward ? "Forwarded message" : "Contractor’s text"}</span>
            : !edited[mode] && !d && job.ai && value
              ? <Wording key={mode} job={job} phone={phone} mode={mode} requests={requests} replace={replace[mode]} />
              : <span>{edited[mode] || d || !value ? "Message" : "Suggested reply"}</span>}
          <div className="flex gap-3">
            {!replying && job.forward && (
              <button type="button" className="dr-link" onClick={() => setOriginal(!original)}>
                {mode === "forward" ? (texts.facilities ? "Use summary" : "Write update") : "Use original"}
              </button>
            )}
            {value && <button type="button" className="dr-link" onClick={() => { change(""); field.current?.focus(); }}>Clear</button>}
          </div>
        </div>
        <textarea ref={field} aria-label="Message" rows={4} maxLength={4000}
          value={value} onChange={e => change(e.target.value)}
          placeholder={replying && job.contacted ? "Already replied. Write another text…" : "Write a text…"}
          className="block w-full resize-y rounded-xl border border-slate-300 p-3 text-base text-slate-900 focus:border-brand focus:outline-2 focus:outline-brand/25" />
        {mode === "forward" && <p className="mt-1.5 text-xs text-slate-600">Text only. Remove any private details before sending.</p>}
      </div>
      <div className="flex items-center gap-3">
        {d && <button type="button" className="dr-link" onClick={cancelEdit}>Cancel edit</button>}
        <button type="button" className={buttonClass + " min-h-11 flex-1"} disabled={!recipients.length || !value.trim() || loading}
          onClick={preview}>{recipients.length > 1 ? "Preview " + recipients.length + " texts" : "Preview text"}</button>
      </div>
    </div>
  );
}

export function Preview({ job, draft, apply, edit }: {
  job: ThreadView; draft: Draft; apply: Apply; edit: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const recipients = [draft.route, ...(draft.additional ?? [])];
  const count = recipients.length;
  const locked = draft.state !== "review";
  return (
    <div className="space-y-3">
      <div className="text-sm">
        <p className="mb-1 text-slate-600">{draft.route.role === "vendor" ? "Vendor" : "Facilities"} · From {displayPhone(draft.route.from)}</p>
        {recipients.map(r => (
          <div key={r.id} className="flex flex-wrap justify-between gap-x-2 py-1">
            <strong>{r.name}</strong><span>{displayPhone(r.recipient)}</span>
          </div>
        ))}
      </div>
      <p className="whitespace-pre-wrap rounded-2xl rounded-br-sm bg-emerald-50 p-3 text-base text-emerald-950" dir="auto">{draft.text}</p>
      {locked ? (
        <>
          <p className="dr-warning">Delivery is unconfirmed. Check with the provider before contacting this person again.</p>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
            I checked delivery with the provider.
          </label>
          <button className="dr-link" disabled={!checked} onClick={() => apply({ mode: "checked", token: draft.token, checked: true })}>Clear without resending</button>
        </>
      ) : (
        <>
          {job.stale || job.reason ? <p className="dr-warning">{job.reason || "The order or contacts changed, or this preview expired. Discard it to start again."}</p> : (
            <>
              {count > 1 && <p className="text-sm text-slate-600">Each person gets a separate copy. They won’t see the other numbers.</p>}
              <button type="button" className={buttonClass + " min-h-11 w-full"}
                onClick={() => apply({ mode: "approve", token: draft.token, approved: true, count: count > 1 ? count : undefined })}>
                Approve &amp; send {count > 1 ? count + " texts" : "text"}
              </button>
            </>
          )}
          <div className="flex justify-between">
            {!job.stale && !job.reason && <button className="dr-link" onClick={edit}>Edit preview</button>}
            <button className="dr-link" onClick={() => apply({ mode: "discard" })}>Discard preview</button>
          </div>
        </>
      )}
    </div>
  );
}
