"use client";
import { useState } from "react";
import { Submit } from "@/components/action-form";
import { Field, inputClass } from "@/components/ui";

export function AlertEditor({ options, initial, missing, complete, template, sent }: {
  options: { id: string; label: string; version: string }[]; initial: string; missing: string; complete: boolean; template: string; sent: string[]
}) {
  const [staff, choose] = useState(initial);
  const [question, edit] = useState(missing);
  const [ready, toggle] = useState(complete);
  const person = options.find(o => o.id === staff);
  return <>
    <Field label="Set event contact"><select className={inputClass} name="staff" value={staff} onChange={e => choose(e.target.value)} required={!!question.trim() || ready}>
      <option value="">Choose staff who opted in</option>
      {options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select></Field>
    <input type="hidden" name="version" value={person?.version ?? ""} />
    {!sent.includes("missing") && <Field label="Missing details" hint="Leave blank to skip. Sends once within 72 hours before start unless setup is done. Clear this question when resolved.">
      <textarea name="question" className={inputClass} maxLength={300} placeholder="How many round tables do you need?" value={question} onChange={e => edit(e.target.value)} />
    </Field>}
    {!sent.includes("ready") && <label className="block"><input type="checkbox" name="ready" checked={ready} onChange={e => toggle(e.target.checked)} /> Text once when all setup tasks are done</label>}
    {(question.trim() || ready) && <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-sm wrap-anywhere">
      <b>Preview · {person?.label ?? "Choose contact"}</b>
      {question.trim() && <p>{template.replace("{{question}}", () => question.trim())}</p>}
      {ready && <p>{template.replace("{{question}}", "Facilities setup is complete.")}</p>}
      <p>Steward fills in the reply code. If already due, texts can go out within two minutes.</p>
    </div>}
    {(question.trim() || ready) && <Submit confirm={question.trim() || ready ? "Approve these automatic texts and set the selected staff member as the event contact?" : undefined}>Approve automatic texts</Submit>}
  </>;
}
