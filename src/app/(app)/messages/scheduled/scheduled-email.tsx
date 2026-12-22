"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { previewScheduledEmail, saveScheduledEmail } from "@/app/actions/scheduled-mail";
import { buttonClass, inputClass } from "@/components/ui";
import { useBackLayer } from "@/components/workspace-back";
import type { Scheduled } from "@/lib/scheduled";
import { editClass, linkButton, Recipients, SendConfirmation } from "./send-confirmation";

type Props = { email: NonNullable<Scheduled["email"]>; date: string; time: string; blocked: boolean };
type Preview = Extract<Awaited<ReturnType<typeof previewScheduledEmail>>, { ok: true }>;
type Mail = Preview["original"];
type Mode = "preview" | "edit" | "confirm";
type Panel = { mode: Mode; data: Preview; draft: Mail; restore: boolean };

function links(text: string) {
  return (text.match(/\[link \d+\]/g) ?? []).sort();
}

function MailPreview({ mail }: { mail: Mail }) {
  return <div className="mt-2 rounded-xl border border-slate-200 bg-white text-sm wrap-anywhere" data-email-preview>
    <p className="border-b border-slate-100 px-3 py-2 font-semibold">{mail.subject}</p>
    <div className="max-h-80 overflow-y-auto p-3 leading-relaxed whitespace-pre-wrap" tabIndex={0} aria-label="Email body">
      {mail.text.split(/(\[link \d+\])/g).map((part, i) => i % 2
        ? <span className="rounded bg-brand-soft px-1 font-medium text-brand-dark" key={i}>{part}</span>
        : part)}
    </div>
    {links(mail.text).length > 0 && <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-600">
      Steward inserts each secure link when it sends the email.
    </p>}
  </div>;
}

export function ScheduledEmail({ email, date, time, blocked }: Props) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const subject = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<Mode>("preview");
  const id = useId();
  const mode = panel?.mode;
  const saved = panel?.data.custom ?? panel?.data.original;
  const changed = !!panel && (panel.restore || panel.draft.subject !== saved?.subject || panel.draft.text !== saved?.text);
  const required = panel ? links(panel.data.original.text) : [];
  const problem = !panel || panel.restore ? "" :
    !panel.draft.subject.trim() || !panel.draft.text.trim() ? "Enter a subject and a message." :
    links(panel.draft.subject).length || required.join() !== links(panel.draft.text).join() ?
      "Keep each original link label exactly once in the message body." : "";

  useEffect(() => {
    if (mode === "edit") subject.current?.focus({ preventScroll: true });
    if (!mode && trigger.current === "edit") editButton.current?.focus({ preventScroll: true });
    if (!mode && trigger.current === "confirm") sendButton.current?.focus({ preventScroll: true });
  }, [mode]);

  function close() {
    if (pending) return;
    setPanel(null);
    setError("");
  }
  function back() {
    if (pending || (changed && !window.confirm("Discard your changes to this email?"))) return;
    close();
  }
  useBackLayer(mode === "edit" || mode === "preview", back);

  function open(next: Mode) {
    if (pending || (next === "confirm" && (blocked || !email.to.length))) return;
    trigger.current = next;
    setNotice("");
    setError("");
    if (mode === next) return close();
    // Read the current saved message for each action, including a fresh confirmation.
    startTransition(async () => {
      try {
        const data = await previewScheduledEmail(email.id);
        if (!data.ok) {
          setPanel(null);
          setError(data.error);
          return;
        }
        setPanel({ mode: next, data, draft: data.custom ?? data.original, restore: false });
      } catch {
        setPanel(null);
        setError("Couldn’t load the email. Check your connection and try again.");
      }
    });
  }

  function save() {
    if (!panel || mode !== "edit" || !changed || pending || problem) return;
    startTransition(async () => {
      setError("");
      try {
        const result = await saveScheduledEmail(email.id, panel.data.version, panel.restore ? null : panel.draft);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setPanel(null);
        setNotice(panel.restore ? "Default restored for this email." : "Saved for this email only.");
      } catch {
        setError("Couldn’t confirm the change. Refresh the schedule before trying again.");
      }
    });
  }

  function update(fields: Partial<Mail>) {
    if (!panel) return;
    setPanel({ ...panel, draft: { ...panel.draft, ...fields }, restore: false });
    setError("");
  }

  return <div className="min-w-0 sm:col-span-2 sm:col-start-2" data-scheduled-email
    onKeyDown={e => { if (e.key === "Escape" && (mode === "edit" || mode === "preview")) back(); }}>
    {(!panel || mode === "preview") && <>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 sm:gap-x-4">
        <button type="button" ref={editButton} className={editClass} disabled={pending} onClick={() => open("edit")}>Edit email</button>
        <button type="button" className={linkButton} disabled={pending} aria-expanded={mode === "preview"}
          onClick={() => open("preview")}>{mode === "preview" ? "Hide preview" : "See the email"}</button>
        <button type="button" ref={sendButton} className={linkButton} disabled={pending || blocked || !email.to.length}
          aria-label="Send email now" onClick={() => open("confirm")}>Send now</button>
        {email.edited && <span className="rounded-md bg-brand-soft px-2 py-1 text-xs font-semibold text-brand-dark">Edited</span>}
        {(notice || pending) && <p role="status" className="text-sm text-brand">{pending ? "Loading email…" : notice}</p>}
      </div>
      {error && <p role="alert" className="mt-2 text-sm font-medium text-red-800">{error}</p>}
    </>}
    {panel && mode === "preview" && <div className="mt-1 rounded-xl bg-slate-50 p-3">
      <Recipients to={panel.data.to}/>
      <MailPreview mail={panel.draft}/>
    </div>}
    {panel && mode === "confirm" && (
      <SendConfirmation id={email.id} channel="email" to={panel.data.to} expected={panel.data.version}
        when={date + " · " + time} blocked={blocked} close={close}>
        <MailPreview mail={panel.draft}/>
      </SendConfirmation>
    )}
    {panel && mode === "edit" && (
      <form aria-label={"Edit email for " + date} className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4"
        onSubmit={e => { e.preventDefault(); save(); }}>
        <fieldset className="min-w-0" disabled={pending}>
          <h3 className="font-semibold tracking-tight">Email for {date} only</h3>
          <Recipients to={panel.data.to}/>
          <p className="mt-1 text-sm text-slate-600">
            {!panel.restore && "Your edits keep this wording and the current list, even if the data changes. "}
            Saving won’t send the email now or change any texts.
          </p>
          <label htmlFor={id + "-subject"} className="mt-3 block text-sm font-semibold">Subject</label>
          <input ref={subject} id={id + "-subject"} type="text" required className={inputClass + " mt-1 text-base!"}
            value={panel.draft.subject} maxLength={200} onChange={e => update({ subject: e.target.value })}/>
          <div className="mt-3 flex items-center justify-between gap-2">
            <label htmlFor={id} className="text-sm font-semibold">Message</label>
            <span className="text-xs text-slate-600 tabular-nums">{panel.draft.text.length.toLocaleString("en-US")} / 30,000</span>
          </div>
          {required.length > 0 && <p id={id + "-hint"} className="mt-1 text-sm leading-relaxed text-slate-600 wrap-anywhere">
            Keep each secure link label exactly once in the message. <strong>{required.join(" ")}</strong>
          </p>}
          <textarea id={id} aria-describedby={required.length ? id + "-hint" : undefined} required rows={8}
            className={inputClass + " mt-1 text-base!"} maxLength={30000} value={panel.draft.text}
            onChange={e => update({ text: e.target.value })}/>
          <details className="mt-2">
            <summary className="cursor-pointer py-2 text-sm font-semibold text-brand">Preview changes</summary>
            <MailPreview mail={panel.draft}/>
          </details>
          {panel.restore && <p className="text-sm text-brand" role="status">Save to restore the automatic wording.</p>}
          {(error || problem) && <p role="alert" className="mt-2 text-sm font-medium text-red-800">{error || problem}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button type="submit" className={buttonClass} disabled={!changed || !!problem}>{pending ? "Saving…" : "Save email"}</button>
            <button type="button" className={linkButton} onClick={close}>Cancel</button>
            {(panel.data.custom || changed) && <button type="button" className={linkButton + " sm:ml-auto"} disabled={panel.restore}
              onClick={() => {
                setPanel({ ...panel, draft: panel.data.original, restore: !!panel.data.custom });
                setError("");
              }}>Restore default</button>}
          </div>
        </fieldset>
      </form>
    )}
  </div>;
}
