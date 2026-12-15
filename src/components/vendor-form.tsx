import { saveVendor } from "@/app/actions/vendors";
import type { Vendor } from "@/db/schema";
import { ASSET_CATEGORIES } from "@/lib/constants";
import { ActionForm, Submit } from "./action-form";
import { Field, inputClass } from "./ui";

const check = "h-4 w-4 rounded border-slate-300";

export function VendorForm({ vendor, sites, trades = ASSET_CATEGORIES, preset }: { vendor?: Vendor; sites: { id: string; name: string }[]; trades?: string[]; preset?: { name?: string; phone?: string } }) {
  // keep a trade this vendor already has even if it was later taken off the list
  const all = [...trades, ...(vendor?.trades ?? []).filter((t) => !trades.includes(t))];
  return (
    <ActionForm action={saveVendor.bind(null, vendor?.id ?? null)} className="space-y-5">
      <Field label="Company name">
        <input name="name" required maxLength={200} defaultValue={vendor?.name ?? preset?.name} placeholder="e.g. Desert Air Mechanical" className={inputClass} />
      </Field>
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-slate-700">Trades</legend>
        <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
          {all.map((c) => (
            <label key={c} className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" name="trades" value={c} defaultChecked={vendor?.trades.includes(c)} className={check} />
              {c}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">Work orders for these trades will suggest this vendor.</p>
      </fieldset>
      {sites.length > 1 && (
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-slate-700">Sites served</legend>
          <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
            {sites.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" name="siteIds" value={s.id} defaultChecked={vendor?.siteIds.includes(s.id)} className={check} />
                {s.name}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">Leave all unchecked if they serve every site.</p>
        </fieldset>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Main contact">
          <input name="contactName" maxLength={120} defaultValue={vendor?.contactName ?? ""} className={inputClass} />
        </Field>
        <Field label="Phone">
          <input name="phone" type="tel" maxLength={40} defaultValue={vendor?.phone ?? preset?.phone ?? ""} className={inputClass} />
        </Field>
        <Field label="Dispatch email" hint="Job links are sent here." className="sm:col-span-2">
          <input name="email" type="email" maxLength={200} defaultValue={vendor?.email ?? ""} className={inputClass} />
        </Field>
      </div>
      <label className="flex items-start gap-3 text-sm text-slate-700">
        <input type="checkbox" name="smsConsent" defaultChecked={!!vendor?.smsConsentAt} className="mt-0.5 h-5 w-5 shrink-0" />
        <span>
          This vendor agreed to get job texts at the phone number above.
          <span className="block text-xs text-slate-500">
            Ask them first. They can reply STOP at any time. Message and data rates may apply.
          </span>
        </span>
      </label>
      <Field label="Address">
        <input name="address" maxLength={300} defaultValue={vendor?.address ?? ""} className={inputClass} />
      </Field>
      <Field label="Notes" hint="Rates, account number, after-hours line, insurance expiry.">
        <textarea name="notes" rows={3} defaultValue={vendor?.notes ?? ""} className={inputClass} />
      </Field>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" name="preferred" defaultChecked={vendor?.preferred} className={check} />
        Preferred: pick this vendor first when several match
      </label>
      {vendor && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="hidden" name="active" value="off" />
          <input type="checkbox" name="active" value="on" defaultChecked={vendor.active} className={check} />
          Active (uncheck to stop using this vendor)
        </label>
      )}
      <div>
        <Submit>{vendor ? "Save changes" : "Add vendor"}</Submit>
      </div>
    </ActionForm>
  );
}
