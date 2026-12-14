"use client";

import { resolveLooseEnd } from "@/app/actions/setup-walk";
import type { LooseEnd } from "@/lib/checklist";
import { ActionForm, Submit } from "./action-form";
import { inputClass } from "./ui";

/** One thing to look up, with the box to answer it. */
export function LooseEndRow({ walkId, end }: { walkId: string; end: LooseEnd }) {
  const action = resolveLooseEnd.bind(null, walkId, end.answerId, end.key);
  const isLast = end.key.startsWith("last:");
  return (
    <ActionForm action={action} className="px-4 py-3.5">
      <div data-loose={`${end.subject} | ${end.missing}`} className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">{end.missing}</p>
          <p className="text-sm text-slate-500">{end.subject}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {end.kind === "result" ? (
            <select name="value" defaultValue="" aria-label="Result" className={`${inputClass} !w-36`}>
              <option value="" disabled>Choose…</option>
              <option value="pass">Pass / Yes</option>
              <option value="fail">Fail / No</option>
              <option value="na">N/A</option>
            </select>
          ) : end.kind === "yesno" ? (
            <select name="value" defaultValue="" aria-label={end.missing} className={`${inputClass} !w-36`}>
              <option value="" disabled>Choose…</option>
              <option>Yes</option>
              <option>No</option>
            </select>
          ) : (
            <input
              name="value"
              type={end.kind === "date" ? "date" : "text"}
              inputMode={end.kind === "number" ? "decimal" : undefined}
              maxLength={300}
              aria-label={end.missing}
              className={`${inputClass} !w-44`}
            />
          )}
          <Submit>Save</Submit>
          {end.kind !== "result" && (
            <button name="unknown" value="1" className="text-sm font-medium text-slate-500 hover:text-slate-800 hover:underline">
              {isLast ? "Never done" : "Nobody knows"}
            </button>
          )}
        </div>
      </div>
    </ActionForm>
  );
}
