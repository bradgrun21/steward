import { setMapLook } from "@/app/actions/maps";
import { MAP_ICONS } from "@/lib/map-look";
import { ActionForm, Submit } from "./action-form";
import { inputClass } from "./ui";

/** Sets the number and picture a piece of equipment shows on the map. */
export function MapLook({ asset, compact = false }: { asset: { id: string; category: string; mapLabel: string | null; mapIcon: string | null }; compact?: boolean }) {
  const own = asset.mapIcon && !MAP_ICONS.some((i) => i.icon === asset.mapIcon) ? asset.mapIcon : "";
  const pick = (
    <select name="icon" defaultValue={!compact && own ? "" : (asset.mapIcon ?? "")} aria-label="Picture" className={`${inputClass} ${compact ? "!w-auto !py-1.5" : ""}`}>
      <option value="">No picture</option>
      {compact && own && <option value={own}>{own} Your own</option>}
      {MAP_ICONS.map((i) => (
        <option key={i.icon} value={i.icon}>
          {i.icon} {i.name}
        </option>
      ))}
    </select>
  );
  if (compact) {
    return (
      <div data-map-look>
        <ActionForm key={`${asset.mapLabel}|${asset.mapIcon}`} action={setMapLook.bind(null, asset.id)} className="no-print flex flex-wrap items-center gap-2">
          <input name="label" defaultValue={asset.mapLabel ?? ""} maxLength={5} placeholder="No." aria-label="Number on the unit" className={`${inputClass} !w-16 !py-1.5 text-center`} />
          {pick}
          <Submit variant="secondary" className="!px-3 !py-1.5">Save</Submit>
        </ActionForm>
      </div>
    );
  }
  return (
    <div data-map-look>
      <ActionForm key={`${asset.mapLabel}|${asset.mapIcon}`} action={setMapLook.bind(null, asset.id)} className="space-y-3">
        <label className="block text-sm font-medium text-slate-700">
          Number on the unit
          <input name="label" defaultValue={asset.mapLabel ?? ""} maxLength={5} placeholder="e.g. 1 or A3" className={`${inputClass} mt-1`} />
          <span className="mt-1 block text-xs font-normal text-slate-500">Shown on its pin instead of the running number, so the map matches what&apos;s painted on it.</span>
        </label>
        <label className="block text-sm font-medium text-slate-700">
          Picture on the pin
          <span className="mt-1 block">{pick}</span>
        </label>
        <label className="block text-sm font-medium text-slate-700">
          Or your own emoji
          <input name="iconOwn" defaultValue={own} maxLength={16} placeholder="Paste one emoji" className={`${inputClass} mt-1`} />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="allOfType" value="1" className="h-4 w-4 rounded border-slate-300" />
          Use this picture for everything under {asset.category}
        </label>
        <Submit variant="secondary" className="w-full">Save how it looks</Submit>
      </ActionForm>
    </div>
  );
}
