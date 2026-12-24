"use client";

import { useState } from "react";
import { TabChecks } from "./tab-checks";
import { Field, inputClass } from "./ui";

export type Level = "admin" | "staff" | "client";
export const LEVEL_LABEL: Record<Level, string> = { admin: "Admin", staff: "Staff", client: "Client" };

const HINT: Record<Level, string> = {
  admin: "Can do everything here, including inviting people.",
  staff: "Works in Steward. Sees the screens ticked below.",
  client: "Only sees their own page: open work, spending, approvals and upcoming inspections. They can report a problem.",
};

export function ApproveCheck({ checked = false }: { checked?: boolean }) {
  return (
    <label className="flex items-start gap-2 text-sm text-slate-700">
      <input type="checkbox" name="canApprove" defaultChecked={checked} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
      <span>
        Can approve work
        <span className="block text-xs text-slate-500">They can approve or turn down work waiting for approval, and set its spending limit.</span>
      </span>
    </label>
  );
}

/** A person's level, and the choices that go with it. */
export function LevelFields({ level = "staff", hidden, canApprove, canDirect, disabled }: { level?: Level; hidden?: string[]; canApprove?: boolean; canDirect?:boolean; disabled?: boolean }) {
  const [value, setValue] = useState<Level>(level);
  return (
    <>
      <Field label="Level" hint={HINT[value]}>
        <select name="role" value={value} onChange={(e) => setValue(e.target.value as Level)} disabled={disabled} className={inputClass}>
          <option value="staff">Staff</option>
          <option value="client">Client</option>
          <option value="admin">Admin</option>
        </select>
      </Field>
      {value === "staff" && <TabChecks hidden={hidden} />}
      {value==="staff"&&canDirect!==undefined&&<label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="canDirect" defaultChecked={canDirect} className="mt-1"/>
        <span>Director Dashboard<small className="block text-slate-600">View team workload and assign work on allowed screens. Approval rights stay unchanged.</small></span>
      </label>}
      {value === "client" && <ApproveCheck checked={canApprove} />}
    </>
  );
}
