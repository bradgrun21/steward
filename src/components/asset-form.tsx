import { saveAsset } from "@/app/actions/assets";
import type { Asset } from "@/db/schema";
import { ASSET_CATEGORIES } from "@/lib/constants";
import type { LocationOption } from "@/lib/queries";
import { captureKind } from "@/lib/capture";
import { ActionForm, Submit } from "./action-form";
import { KindFields } from "./capture-form";
import { LifeField } from "./life-field";
import { PhotoInput } from "./photo-input";
import { Field, inputClass } from "./ui";
import { LocationOptions } from "./location-options";

export function AssetForm({ asset, locations, trades = ASSET_CATEGORIES }: { asset?: Asset; locations: LocationOption[]; trades?: string[] }) {
  const categories = asset && !trades.includes(asset.category) ? [asset.category, ...trades] : trades;
  const kind = captureKind(asset?.kind);
  return (
    <ActionForm action={saveAsset.bind(null, asset?.id ?? null)} className="space-y-4">
      <Field label="Name">
        <input name="name" required maxLength={200} defaultValue={asset?.name} placeholder="e.g. Rooftop unit 3 (Sanctuary)" className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category">
          <select name="category" defaultValue={asset?.category ?? "HVAC"} className={inputClass}>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Location">
          <select name="locationId" defaultValue={asset?.locationId ?? ""} className={inputClass}>
            <option value="">Not set</option>
            <LocationOptions locations={locations} />
          </select>
        </Field>
        {kind && <KindFields kind={kind} details={asset?.details ?? {}} />}
        {!kind && (
          <>
        <Field label="Manufacturer">
          <input name="manufacturer" maxLength={120} defaultValue={asset?.manufacturer ?? ""} className={inputClass} />
        </Field>
        <Field label="Model">
          <input name="model" maxLength={120} defaultValue={asset?.model ?? ""} className={inputClass} />
        </Field>
        <Field label="Serial number">
          <input name="serialNumber" maxLength={120} defaultValue={asset?.serialNumber ?? ""} className={inputClass} />
        </Field>
        <Field label="Installed">
          <input name="installDate" type="date" defaultValue={asset?.installDate ?? ""} className={inputClass} />
        </Field>
        <Field label="Warranty expires">
          <input name="warrantyExpires" type="date" defaultValue={asset?.warrantyExpires ?? ""} className={inputClass} />
        </Field>
        <LifeField value={asset?.expectedLifeYears ?? null} />
        <Field label="Price paid ($)" hint="What it cost when bought, installed. Used for book value on the capital plan.">
          <input name="purchaseCost" inputMode="numeric" defaultValue={asset?.purchaseCost ?? ""} className={inputClass} />
        </Field>
        <Field label="Replacement cost ($)" hint="A rough figure is fine. It feeds the replacement forecast.">
          <input name="replacementCost" inputMode="numeric" defaultValue={asset?.replacementCost ?? ""} className={inputClass} />
        </Field>
          </>
        )}
        {asset && (
          <Field label="Status">
            <select name="status" defaultValue={asset.status} className={inputClass}>
              <option value="active">In service</option>
              <option value="retired">Retired</option>
            </select>
          </Field>
        )}
      </div>
      <Field label="Notes" hint={kind ? undefined : "Filter sizes, shutoff locations, who services it."}>
        <textarea name="notes" rows={3} defaultValue={asset?.notes ?? ""} className={inputClass} />
      </Field>
      <PhotoInput name="photo" multiple={false} label={asset?.photo ? "Replace photo" : "Add a photo"} />
      {asset && asset.photos.length > 0 && (
        <fieldset>
          <legend className="text-sm font-medium text-slate-700">More photos (untick one to remove it)</legend>
          <input type="hidden" name="photosShown" value="1" />
          <div className="mt-2 flex flex-wrap gap-3">
            {asset.photos.map((p) => (
              <label key={p} className="relative block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/files/${p}`} alt="" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
                <input type="checkbox" name="keepPhoto" value={p} defaultChecked className="absolute left-1.5 top-1.5 h-5 w-5 rounded border-slate-300" aria-label="Keep this photo" />
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {asset && <PhotoInput name="extraPhotos" label="Add more photos" />}
      <div>
        <Submit>{asset ? "Save changes" : "Add asset"}</Submit>
      </div>
    </ActionForm>
  );
}
