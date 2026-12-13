import { saveAccount } from "@/app/actions/utilities";
import type { UtilityAccount } from "@/db/schema";
import type { LocationOption } from "@/lib/queries";
import { UTILITY_LABEL, UTILITY_TYPES } from "@/lib/utilities";
import { ActionForm, Submit } from "./action-form";
import { Field, inputClass } from "./ui";

export function AccountForm({ account, sites }: { account?: UtilityAccount; sites: LocationOption[] }) {
  return (
    <ActionForm action={saveAccount.bind(null, account?.id ?? null)} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" hint="One per meter, e.g. “Main building electric”.">
          <input name="name" required maxLength={120} defaultValue={account?.name} className={inputClass} />
        </Field>
        <Field label="Type">
          <select name="type" defaultValue={account?.type ?? "electric"} className={inputClass}>
            {UTILITY_TYPES.map((t) => (
              <option key={t} value={t}>{UTILITY_LABEL[t]}</option>
            ))}
          </select>
        </Field>
        <Field label="Building">
          <select name="siteId" defaultValue={account?.siteId ?? ""} className={inputClass}>
            <option value="">All / not set</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Measured in" hint="kWh, gal, therms… Leave blank for the usual unit.">
          <input name="unit" maxLength={20} defaultValue={account?.unit ?? ""} className={inputClass} />
        </Field>
        <Field label="Provider">
          <input name="provider" maxLength={120} defaultValue={account?.provider ?? ""} className={inputClass} />
        </Field>
        <Field label="Account number">
          <input name="accountNumber" maxLength={60} defaultValue={account?.accountNumber ?? ""} className={inputClass} />
        </Field>
      </div>
      {account && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="hidden" name="active" value="off" />
          <input type="checkbox" name="active" value="on" defaultChecked={account.active} className="h-4 w-4 rounded border-slate-300" />
          Active (uncheck when the account is closed)
        </label>
      )}
      <Submit variant={account ? "secondary" : "primary"}>{account ? "Save changes" : "Add account"}</Submit>
    </ActionForm>
  );
}
