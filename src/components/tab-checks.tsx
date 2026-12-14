import { TABS } from "@/lib/tabs";

/** A tick box per screen. Ticked means the person can open it. */
export function TabChecks({ hidden = [] }: { hidden?: string[] }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-700">Screens a staff member can open</legend>
      <p className="text-xs text-slate-500">Dashboard and their own password are always available. Admins see everything.</p>
      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
        {TABS.map((t) => (
          <label key={t.key} className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              name="tab"
              value={t.key}
              defaultChecked={!hidden.includes(t.key)}
              className="h-4 w-4 rounded border-slate-300"
            />
            {t.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
