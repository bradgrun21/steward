"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icon";
import { useBackLayer } from "@/components/workspace-back";
import type { ThreadView } from "@/lib/inbox-draft";
import type { PendingReply } from "@/lib/contractor-replies";
import { NeedsMatch, type Resolve } from "../../../organization/operations/replies";
import { resolveReply } from "../../../organization/operations/actions";
import { Editor, Preview, type Apply } from "./draft-editor";
import { openDraft, updateDraft } from "./draft-actions";

function Sheet({ title, close, busy, children }: {
  title: string; close: () => void; busy: boolean; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useBackLayer(true, () => { if (!busy) close(); });
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // Follow the visible viewport above the iPhone keyboard. Leave the chat's
    // scroll position alone while the sheet is open.
    const viewport = window.visualViewport;
    const resize = () => {
      if (!viewport) return;
      element.style.setProperty("--dr-height", viewport.height + "px");
      element.style.setProperty("--dr-bottom",
        Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + "px");
    };
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    return () => {
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      element.close();
    };
  }, []);
  return (
    <dialog ref={dialog} aria-label={title} className="st-dialog dr-sheet"
      onCancel={e => { e.preventDefault(); if (!busy) close(); }}
      onClick={e => { if (e.target === dialog.current && !busy) close(); }}>
      <div>
        <div className="dr-head">
          <h2>{title}</h2>
          <button type="button" disabled={busy} onClick={close} aria-label="Close">
            <Icon name="close" className="size-5" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function HeldTexts({ texts }: { texts: PendingReply[] }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resolve: Resolve = async (...args) => {
    setBusy(true);
    setError("");
    try {
      const result = await resolveReply(...args);
      setError(result.error || "");
    } catch { setError("Couldn’t confirm the match. Refresh and check again."); }
    finally { setBusy(false); }
  };
  return (
    <div className="shrink-0 px-3 pt-2">
      <button className="min-h-11 w-full rounded-xl bg-amber-50 px-3 text-sm font-semibold text-amber-900" onClick={() => setOpen(true)}>
        {texts.length === 1 ? "Match one text" : "Match " + texts.length + " texts"} · Private
      </button>
      {open && <Sheet title="Match texts" close={() => setOpen(false)} busy={busy}>
        <div className="od op !p-4">
          {error && <p className="dr-warning" role="alert">{error}</p>}
          <NeedsMatch replies={texts} resolve={resolve} busy={busy} />
        </div>
      </Sheet>}
    </div>
  );
}

function More({ job, apply }: { job: ThreadView; apply: Apply }) {
  return (
    <details className="dr-more">
      <summary>Work order options</summary>
      {job.summary && <p className="pb-2 text-sm text-slate-600">{job.summary}</p>}
      {job.unread > 0 ? job.reviewId ? (
        <button type="button" className="dr-link" onClick={() => apply({ mode: "review", replyId: job.reviewId! })}>
          <Icon name="check" className="size-4" />
          {job.unread > 1 ? "Mark all " + job.unread + " texts reviewed" : "Mark reviewed"}
        </button>
      ) : <p className="text-sm">Another conversation also has a reply to review.</p> : !job.verified && (
        <div>
          <p className="text-sm text-slate-600">Check back later · No text will be sent</p>
          <div className="flex gap-4">
            {([15, 60, 1440] as const).map(minutes => (
              <button key={minutes} type="button" className="dr-link"
                onClick={() => apply({ mode: "follow", stamp: job.stamp, minutes })}>
                {minutes === 15 ? "15 min" : minutes === 60 ? "1 hour" : "24 hours"}
              </button>
            ))}
          </div>
        </div>
      )}
    </details>
  );
}

type Order = { id: string; number: number; title: string };
export function DraftSheet({ phone, orders, latestId, manual }: {
  phone: string; orders: Order[]; latestId?: string; manual: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<ThreadView | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [seen, setSeen] = useState(latestId);
  const order = orders.find(o => o.id === selected) ?? orders[0];
  const preview = job?.draft && !editing ? job.draft : undefined;
  const staleThread = !!job && (seen !== latestId || job.id !== order.id);
  const active = useRef(0);

  async function load(id: string) {
    const seq = ++active.current;
    setSelected(id);
    setBusy(true);
    setJob(null);
    setEditing(false);
    setError("");
    setNotice("");
    setSeen(latestId);
    try {
      const next = await openDraft({ phone, id });
      if (seq !== active.current) return;
      setJob(next);
      if (!next) setError("This order is no longer available here.");
    } catch { setError("Couldn’t load the draft. Try again."); }
    finally { if (seq === active.current) setBusy(false); }
  }
  async function refresh() {
    if (!job) return;
    const next = await openDraft({ phone, id: job.id });
    setJob(next);
    if (!next) setError("Check the latest conversation before continuing.");
  }
  const apply: Apply = async action => {
    if (!job || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await updateDraft({ phone, id: job.id }, job.revision, action);
      if (result.error) {
        setError(result.error);
        if (action.mode === "approve") await refresh();
        return;
      }
      if (action.mode === "approve" || action.mode === "follow") {
        const count = (job.draft?.additional?.length ?? 0) + 1;
        setNotice(action.mode === "follow" ? "Follow-up saved" :
          count > 1 ? count + " separate texts sent" : "Text sent to " + job.draft?.route.name);
        setOpen(false);
        setJob(null);
        setSelected("");
        return;
      }
      setEditing(false);
      await refresh();
      if (action.mode === "review") setNotice("Reviewed. No text sent.");
    } catch {
      setJob(null);
      setError(action.mode === "approve" ? "Couldn’t confirm delivery. Check the conversation before retrying." : "Couldn’t confirm your changes. Reopen the draft.");
    } finally { setBusy(false); }
  };
  return (
    <div className="shrink-0 border-t border-slate-200 bg-white p-2">
      {!open && notice && <p role="status" className="pb-1 text-center text-sm text-brand">{notice}</p>}
      <button type="button" aria-haspopup="dialog" className="dr-trigger"
        onClick={() => { setOpen(true); void load(order.id); }}>
        <Icon name="edit" className="size-5" />
        <strong>Draft reply</strong>
        <span className="ml-auto truncate">#{order.number} · {order.title}</span>
        <Icon name="down" className="size-4 rotate-180" />
      </button>
      {open && (
        <Sheet title={preview ? "Review before sending" : editing ? "Edit preview" : "Draft reply"}
          close={() => { setOpen(false); setNotice(""); }} busy={busy}>
          <fieldset disabled={busy} aria-busy={busy} className="dr-content space-y-3">
            {orders.length > 1 ? (
              <select aria-label="Work order" value={order.id} onChange={e => load(e.target.value)}
                className="min-h-11 w-full truncate rounded-xl border border-slate-200 bg-white px-2 text-base">
                {orders.map(o => <option key={o.id} value={o.id}>#{o.number} · {o.title}</option>)}
              </select>
            ) : (
              <p className="truncate text-sm text-slate-600" title={order.title}>
                <strong className="text-brand">#{order.number}</strong> · {job?.location || order.title}
              </p>
            )}
            {error && <p className="dr-warning" role="alert">{error}</p>}
            {notice && <p role="status" className="text-sm text-brand">{notice}</p>}
            {busy && !job && <p role="status" className="py-4 text-center text-sm text-slate-600">Loading draft…</p>}
            {staleThread || (!busy && !job) ? (
              <div className="dr-warning">
                {staleThread && !error && <p>The conversation changed. Check the latest text before continuing.</p>}
                <button className="dr-link" onClick={() => load(order.id)}>Reload draft</button>
              </div>
            ) : job && (
              <>
                {job.variance && <p className="dr-warning"><strong>{job.estimate}</strong> · {job.variance}</p>}
                {preview ? (
                  <Preview key={preview.token} job={job} draft={preview} apply={apply} edit={() => setEditing(true)} />
                ) : job.reason ? (
                  <div className="text-sm">
                    <p>{job.reason}</p>
                    {job.recover && job.replyId && (
                      <button className="dr-link" onClick={() => apply({ mode: "recover", replyId: job.replyId! })}>
                        {job.recover === "verified" ? "Confirm Facilities verified" : "Confirm Facilities reported an issue"}
                      </button>
                    )}
                  </div>
                ) : (
                  <Editor key={job.id + (job.draft?.token || "")} job={job} phone={phone} apply={apply} refresh={refresh}
                    cancelEdit={() => setEditing(false)} />
                )}
                {!job.draft && !job.recover && <More key={job.reviewId ?? "reviewed"} job={job} apply={apply} />}
                {!job.vendor && !job.draft && !job.hold && !job.reason && manual && (
                  <details className="dr-more"><summary>Text this number directly</summary>{manual}</details>
                )}
              </>
            )}
          </fieldset>
        </Sheet>
      )}
    </div>
  );
}
