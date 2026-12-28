import { automaticVendorSends } from "@/lib/vendor-switch";
import { WorkLocations } from "./work-locations";
import { GroupSummary } from "@/components/nested-list";
import { saveTask } from "@/app/actions/maintenance";
import type { PmTask } from "@/db/schema";
import { ASSET_CATEGORIES, INTERVAL_UNITS } from "@/lib/constants";
import type { LocationOption } from "@/lib/queries";
import { REMINDER_OPTIONS } from "@/lib/reminder-options";
import { ActionForm, Submit } from "./action-form";
import { Field, inputClass } from "./ui";


export function TaskForm({
  task,
  locations,
  assets,
  team,
  presetAssetId,
  preset,
  vendors = [],
  today,
  photo,
  trades = ASSET_CATEGORIES,
}: {
  /** a photo of the sticker this is being set up from */
  photo?: string;
  trades?: string[];
  task?: PmTask;
  preset?: Partial<PmTask>;
  vendors?: { id: string; name: string }[];
  locations: LocationOption[];
  assets: { id: string; name: string }[];
  team: { id: string; name: string }[];
  presetAssetId?: string;
  today: string;
}) {
  // a template fills the form in the same way an existing task would
  const v = task ?? preset;
  return (
    <ActionForm action={saveTask.bind(null, task?.id ?? null)} className="space-y-4">
      {photo && <input type="hidden" name="stickerPhoto" value={photo} />}
      <Field label="Task">
        <input name="title" required maxLength={200} defaultValue={v?.title} placeholder="e.g. Replace HVAC filters" className={inputClass} />
      </Field>
      <Field label="Instructions" hint="Copied into each work order: steps, parts, filter sizes.">
        <textarea name="instructions" rows={4} defaultValue={v?.instructions ?? ""} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <span className="mb-1 block text-sm font-medium text-slate-700">Repeats every</span>
          <div className="flex gap-2">
            <input name="intervalValue" type="number" min={1} max={1000} required defaultValue={v?.intervalValue ?? 3} aria-label="Interval" className={`${inputClass} w-24`} />
            <select name="intervalUnit" defaultValue={v?.intervalUnit ?? "month"} aria-label="Interval unit" className={inputClass}>
              {INTERVAL_UNITS.map((u) => (
                <option key={u} value={u}>{u}s</option>
              ))}
            </select>
          </div>
        </div>
        <Field label="Next due">
          <input name="nextDueDate" type="date" required defaultValue={task?.nextDueDate ?? preset?.nextDueDate ?? today} className={inputClass} />
        </Field>
        <Field label="Open the work order this many days early">
          <input name="leadDays" type="number" min={0} max={365} defaultValue={v?.leadDays ?? 7} className={inputClass} />
        </Field>
        <Field label="Assign to">
          <select name="assignedToId" defaultValue={task?.assignedToId ?? ""} className={inputClass}>
            <option value="">Unassigned</option>
            {team.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Equipment">
          <select name="assetId" defaultValue={task?.assetId ?? presetAssetId ?? ""} className={inputClass}>
            <option value="">None</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </Field>
        <details className="sm:col-span-2" open={(task?.moreAssetIds.length ?? 0) > 0} data-more-units>
          <GroupSummary compact icon="equipment" title="This covers more than one unit"
            summary={task?.moreAssetIds.length ? `${task.moreAssetIds.length} more chosen` : undefined} />
          <p className="mt-1 text-xs text-slate-500">Tick the other units the same visit covers. Each one becomes a line to check off on the work order.</p>
          <div className="mt-2 grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-slate-200 p-2 sm:grid-cols-2">
            {assets.map((a) => (
              <label key={a.id} className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" name="moreAssetIds" value={a.id} defaultChecked={task?.moreAssetIds.includes(a.id)} className="h-4 w-4 rounded border-slate-300" />
                <span className="min-w-0 truncate">{a.name}</span>
              </label>
            ))}
          </div>
        </details>
        <Field label="Trade" hint="Used to suggest vendors for the work order.">
          <select name="category" defaultValue={v?.category ?? ""} className={inputClass}>
            <option value="">Use the asset&apos;s category</option>
            {trades.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Vendor" hint={automaticVendorSends ? "If set, each work order goes straight to this vendor." : "Saved with the task. Choose a vendor and send each work order manually."}>
          <select name="vendorId" defaultValue={v?.vendorId ?? ""} className={inputClass}>
            <option value="">None (our team, or choose each time)</option>
            {vendors.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
        </Field>
        <Field
          label={automaticVendorSends ? "Remind the vendor" : "Vendor reminder date"}
          hint={automaticVendorSends ? "An email with the scope, focus items and photos." : "For planning only. Reminders must be sent manually."}
        >
          <select name="reminderDays" defaultValue={v?.reminderDays?.toString() ?? ""} className={inputClass}>
            {REMINDER_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </Field>
        <WorkLocations locations={locations} recurring initial={task?.locationId ?? ""} editing={!!task} />
      </div>
      <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4">
        <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
          <input type="checkbox" name="compliance" defaultChecked={v?.compliance ?? false} className="h-4 w-4 rounded border-slate-300" />
          This is a required inspection (show it on the Compliance page)
        </label>
        <Field label="Required by" hint="e.g. Fire marshal, water utility, health department, insurer.">
          <input name="authority" maxLength={120} defaultValue={v?.authority ?? ""} className={inputClass} />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="requiresDocument" defaultChecked={v?.requiresDocument ?? false} className="h-4 w-4 rounded border-slate-300" />
          Don&apos;t allow it to be marked done until the report is attached
        </label>
      </fieldset>
      {task && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="hidden" name="active" value="off" />
          <input type="checkbox" name="active" value="on" defaultChecked={task.active} className="h-4 w-4 rounded border-slate-300" />
          Active (uncheck to pause this task)
        </label>
      )}
      <div>
        <Submit>{task ? "Save changes" : "Add recurring work"}</Submit>
      </div>
    </ActionForm>
  );
}
