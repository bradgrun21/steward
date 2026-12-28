"use client";

import { useState } from "react";
import { handleVisit } from "@/app/actions/office-hours";
import { ActionForm, Submit } from "./action-form";
import { Field, inputClass, secondaryButtonClass } from "./ui";

export function OfficeEmail({ to, visitKey, version, draft }: {
  to: string; visitKey: string; version: string; draft: { subject: string; text: string };
}) {
  const [subject, setSubject] = useState(draft.subject);
  const [text, setText] = useState(draft.text);
  const [open, setOpen] = useState(false);
  if (!open) return <button className={secondaryButtonClass} onClick={() => setOpen(true)}>Review email</button>;
  return (
    <div className="min-w-0 basis-full rounded-xl bg-slate-50 p-3">
      <ActionForm action={handleVisit} className="space-y-3">
        <input type="hidden" name="key" value={visitKey} />
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="state" value="" />
        <input type="hidden" name="action" value="email" />
        <p className="break-words text-sm text-slate-700">To <strong>{to}</strong></p>
        <Field label="Subject">
          <input className={inputClass} name="subject" value={subject} required maxLength={200}
            onChange={e => setSubject(e.target.value)} />
        </Field>
        <Field label="Message">
          <textarea className={inputClass} rows={9} value={text} name="text" required maxLength={30000}
            onChange={e => setText(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Submit name="approve" value="yes" confirm={`Send this email to ${to}?`}>Send email</Submit>
          <button type="button" className={secondaryButtonClass} onClick={() => setOpen(false)}>Cancel</button>
        </div>
      </ActionForm>
    </div>
  );
}
