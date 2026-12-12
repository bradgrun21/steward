import { saveTask } from "@/app/actions/maintenance";
import type { PmTask } from "@/db/schema";
import { ASSET_CATEGORIES, INTERVAL_UNITS } from "@/lib/constants";
import type { LocationOption } from "@/lib/queries";
import { ActionForm, Submit } from "./action-form";
import { Field, inputClass } from "./ui";

export function TaskForm({
  task,
  locations,
  assets,
  team,
  presetAssetId,
  today,
}: {
  task?: PmTask;
  locations: LocationOption[];
  assets: { id: string; name: string }[];
  team: { id: string; name: string }[];
  presetAssetId?: string;
  today: string;
}) {
  return (
    <ActionForm action={saveTask.bind(null, task?.id ?? null)} className="space-y-4">
      <Field label="Task">
        <input name="title" required maxLength={200} defaultValue={task?.title} placeholder="e.g. Replace HVAC filters" className={inputClass} />
      </Field>
      <Field label="Instructions" hint="Copied into each work order: steps, parts, filter sizes.">
        <textarea name="instructions" rows={4} defaultValue={task?.instructions ?? ""} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <span className="mb-1 block text-sm font-medium text-slate-700">Repeats every</span>
          <div className="flex gap-2">
            <input name="intervalValue" type="number" min={1} max={1000} required defaultValue={task?.intervalValue ?? 3} aria-label="Interval" className={`${inputClass} w-24`} />
            <select name="intervalUnit" defaultValue={task?.intervalUnit ?? "month"} aria-label="Interval unit" className={inputClass}>
              {INTERVAL_UNITS.map((u) => (
                <option key={u} value={u}>{u}s</option>
              ))}
            </select>
          </div>
        </div>
        <Field label="Next due">
          <input name="nextDueDate" type="date" required defaultValue={task?.nextDueDate ?? today} className={inputClass} />
        </Field>
        <Field label="Open the work order this many days early">
          <input name="leadDays" type="number" min={0} max={365} defaultValue={task?.leadDays ?? 7} className={inputClass} />
        </Field>
        <Field label="Assign to">
          <select name="assignedToId" defaultValue={task?.assignedToId ?? ""} className={inputClass}>
            <option value="">Unassigned</option>
            {team.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Asset">
          <select name="assetId" defaultValue={task?.assetId ?? presetAssetId ?? ""} className={inputClass}>
            <option value="">None</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Trade" hint="Used to route the work order to a vendor.">
          <select name="category" defaultValue={task?.category ?? ""} className={inputClass}>
            <option value="">Use the asset&apos;s category</option>
            {ASSET_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Location">
          <select name="locationId" defaultValue={task?.locationId ?? ""} className={inputClass}>
            <option value="">Not set</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </select>
        </Field>
      </div>
      {task && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="hidden" name="active" value="off" />
          <input type="checkbox" name="active" value="on" defaultChecked={task.active} className="h-4 w-4 rounded border-slate-300" />
          Active (uncheck to pause this task)
        </label>
      )}
      <div>
        <Submit>{task ? "Save changes" : "Add task"}</Submit>
      </div>
    </ActionForm>
  );
}
