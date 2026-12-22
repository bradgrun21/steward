"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { saveScheduledText } from "@/app/actions/scheduled-text";
import { buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { useBackLayer } from "@/components/workspace-back";
import type { Scheduled } from "@/lib/scheduled";

type Props = { sms: NonNullable<Scheduled["sms"]>; date: string; brief: boolean };
type Draft = { expected: string | null; body: string; restore: boolean };
const textButton = "min-h-11 text-sm font-semibold text-brand hover:underline disabled:opacity-50";
const maxLength = 480;

export function ScheduledText({ sms, date, brief }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preview, setPreview] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const editButton = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const wasEditing = useRef(false);
  const editing = !!draft;
  useEffect(() => {
    if (editing) editor.current?.focus({ preventScroll: true });
    else if (wasEditing.current) editButton.current?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);
  const id = useId();
  const saved = sms.custom ?? sms.defaultBody;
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

  const sample = (
    <p data-sms-preview className="mt-1 rounded-xl border border-slate-200 bg-white p-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
      <span className="text-slate-500">{sms.prefix}</span>{" "}
      {body || (brief ? "[Live summary at send time]" : "")}{" "}
      <span className="text-slate-500">{sms.suffix}</span>
    </p>
  );

  return (
    <div className="min-w-0 sm:col-span-2 sm:col-start-2" data-scheduled-text
      onKeyDown={e => { if (e.key === "Escape" && (preview || draft)) back(); }}>
      {!draft && (
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" ref={editButton} className={secondaryButtonClass + " min-h-11 text-brand!"}
            onClick={() => {
              setNotice("");
              setPreview(false);
              setDraft({ expected: sms.custom, body: saved, restore: false });
            }}>
            Edit text
          </button>
          <button type="button" className={textButton} aria-expanded={preview}
            onClick={() => setPreview(!preview)}>{preview ? "Hide preview" : "See the text"}</button>
          {sms.custom !== null && <span className="rounded-md bg-brand-soft px-2 py-1 text-xs font-semibold text-brand-dark">Edited</span>}
          {notice && <span role="status" className="text-sm font-medium text-brand">{notice}</span>}
        </div>
      )}
      {preview && sample}
      {draft && (
        <form className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4" aria-label={"Edit text for " + date}
          onSubmit={e => { e.preventDefault(); save(); }}>
          <fieldset disabled={pending} className="min-w-0">
            <h3 className="font-semibold tracking-tight">Text for {date} only</h3>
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
