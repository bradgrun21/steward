"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { saveScheduledText } from "@/app/actions/scheduled-text";
import { buttonClass, inputClass } from "@/components/ui";
import { useBackLayer } from "@/components/workspace-back";
import type { Scheduled } from "@/lib/scheduled";
import { editClass, linkButton as textButton, Recipients, SendConfirmation } from "./send-confirmation";

type Props = { sms: NonNullable<Scheduled["sms"]>; date: string; time: string; brief: boolean; blocked: boolean };
type Draft = { expected: string | null; body: string; restore: boolean };
const maxLength = 480;

export function ScheduledText({ sms, date, time, brief, blocked }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [preview, setPreview] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const editButton = useRef<HTMLButtonElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const lastPanel = useRef<"edit" | "confirm" | null>(null);
  const editing = !!draft;
  useEffect(() => {
    if (editing) editor.current?.focus({ preventScroll: true });
    else if (lastPanel.current === "edit") editButton.current?.focus({ preventScroll: true });
    else if (lastPanel.current === "confirm") sendButton.current?.focus({ preventScroll: true });
    lastPanel.current = editing ? "edit" : confirming ? "confirm" : null;
  }, [editing, confirming]);
  const id = useId();
  const saved = sms.custom ?? sms.defaultBody;
  const previewBody = sms.custom ?? sms.previewBody ?? sms.defaultBody;
  const recipients = sms.to ?? [];
  const body = draft?.body.trim() ?? saved;
  const changed = draft && (draft.restore || body !== saved);
  const problem = !body ? "Enter a message." :
    body.length > maxLength ? "Keep the message to 480 characters." :
    /[\r\n]/.test(body) ? "Remove line breaks from the message." : "";

  const showProblem = !draft?.restore && !!problem && (!!draft?.body || !brief);

  function close() {
    if (pending) return;
    setDraft(null);
    setPreview(false);
    setError("");
  }
  function back() {
    if (pending || (changed && !window.confirm("Discard your changes to this text?"))) return;
    close();
  }
  useBackLayer(!!draft || preview, back);

  function save() {
    if (!draft || pending || !changed || (!draft.restore && problem)) return;
    startTransition(async () => {
      setError("");
      try {
        // Use the value from when the editor opened, even if another row revalidated the page.
        const result = await saveScheduledText(sms.id, draft.expected, draft.restore ? null : body);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setDraft(null);
        setPreview(false);
        setNotice(draft.restore ? "Default restored for this text." : "Saved for this text only.");
      } catch {
        setError("Couldn’t confirm the change. Refresh and check this text before trying again.");
      }
    });
  }

  const sampleBody = draft ? (body || (brief && sms.previewBody) || "") : previewBody;
  const showOriginal = sms.originalText && (draft ? draft.restore || (!sms.custom && !changed) : !sms.custom);
  const sample = (
    <p data-sms-preview className="mt-1 rounded-xl border border-slate-200 bg-white p-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
      {showOriginal ? sms.originalText : <>
        <span className="text-slate-500">{sms.prefix}</span>{" "}
        {sampleBody || (brief ? "[Live summary at send time]" : "")}{" "}
        <span className="text-slate-500">{sms.suffix}</span>
      </>}
    </p>
  );

  if (confirming) return <div className="min-w-0 sm:col-span-2 sm:col-start-2" data-scheduled-text>
    <SendConfirmation id={sms.id} channel="sms" expected={previewBody} to={recipients}
      when={date + " · " + time} blocked={blocked} close={() => setConfirming(false)}>
      {sample}
      {brief && sms.custom === null && <p className="text-xs text-slate-600">This summary uses the latest figures.</p>}
    </SendConfirmation>
  </div>;

  return (
    <div className="min-w-0 sm:col-span-2 sm:col-start-2" data-scheduled-text
      onKeyDown={e => { if (e.key === "Escape" && (preview || draft)) back(); }}>
      {!draft && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 sm:gap-x-4">
          <button type="button" ref={editButton} className={editClass}
            onClick={() => {
              setNotice("");
              setPreview(false);
              setDraft({ expected: sms.custom, body: saved, restore: false });
            }}>
            Edit text
          </button>
          <button type="button" className={textButton} aria-expanded={preview}
            onClick={() => setPreview(!preview)}>{preview ? "Hide preview" : "See the text"}</button>
          <button type="button" ref={sendButton} className={textButton} aria-label="Send text now"
            disabled={blocked || pending || !recipients.length || !previewBody}
            onClick={() => { setPreview(false); setConfirming(true); }}>Send now</button>
          {sms.custom !== null && <span className="rounded-md bg-brand-soft px-2 py-1 text-xs font-semibold text-brand-dark">Edited</span>}
          {notice && <span role="status" className="text-sm font-medium text-brand">{notice}</span>}
        </div>
      )}
      {preview && <div className="mt-1 rounded-xl bg-slate-50 p-3">
        <Recipients to={recipients}/>
        {sample}
        {brief && sms.custom === null && <p className="mt-2 text-xs text-slate-600">The automatic summary updates at send time.</p>}
      </div>}
      {draft && (
        <form className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4" aria-label={"Edit text for " + date}
          onSubmit={e => { e.preventDefault(); save(); }}>
          <fieldset disabled={pending} className="min-w-0">
            <h3 className="font-semibold tracking-tight">Text for {date} only</h3>
            <Recipients to={recipients}/>
            <p className="mt-1 text-sm text-slate-600">
              {brief && "Your wording replaces the automatic summary for all listed phones on this date. "}
              Saving won’t send a text now or change any emails.
            </p>
            <div className="mt-3 flex items-center justify-between gap-2">
              <label className="text-sm font-semibold" htmlFor={id}>Message</label>
              <span className="text-xs text-slate-600 tabular-nums">{draft.body.length} / {maxLength}</span>
            </div>
            <textarea ref={editor} id={id} className={inputClass + " mt-1 text-base!"} value={draft.body} maxLength={maxLength}
              rows={4} required={!draft.restore} placeholder={brief ? "Write a one-time replacement for the summary" : undefined} aria-describedby={id + "-hint"} aria-invalid={showProblem}
              onChange={e => { setDraft({ ...draft, body: e.target.value, restore: false }); setError(""); }} />
            <p className="mt-1 text-xs leading-relaxed text-slate-600" id={id + "-hint"}>
              Use one line without links. Steward adds the gray text automatically.
            </p>
            <p className="mt-3 text-sm font-semibold">Preview</p>
            {sample}
            {draft.restore && <p className="mt-2 text-sm text-brand" role="status">Save to restore the automatic wording.</p>}
            {(error || showProblem) && (
              <p role="alert" className="mt-2 text-sm font-medium text-red-800">{error || problem}</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
              <button type="submit" className={buttonClass} disabled={!changed || (!draft.restore && !!problem)}>
                {pending ? "Saving…" : "Save text"}
              </button>
              <button type="button" className={textButton} onClick={close}>Cancel</button>
              {(sms.custom !== null || draft.body !== sms.defaultBody) &&
                <button type="button" className={textButton + " sm:ml-auto"} disabled={draft.restore}
                  onClick={() => {
                    setDraft({ ...draft, body: sms.defaultBody, restore: draft.expected !== null });
                    setError("");
                  }}>
                  Restore default
                </button>}
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
