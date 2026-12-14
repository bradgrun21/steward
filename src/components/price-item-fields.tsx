import { PRICE_UNITS, UNIT_LABEL } from "@/lib/price-units";
import { Field, inputClass } from "./ui";

/** Trade, name and unit of a price book item. */
export function PriceItemFields({ item, trades }: { item?: { trade: string; name: string; unit: string; notes: string | null }; trades: string[] }) {
  return (
    <>
      <datalist id="price-trades">
        {trades.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <div className="grid gap-3 sm:grid-cols-[11rem_minmax(0,1fr)_9rem]">
        <Field label="Trade">
          <input name="trade" list="price-trades" required maxLength={60} defaultValue={item?.trade} placeholder="e.g. HVAC" className={inputClass} />
        </Field>
        <Field label="Item">
          <input name="name" required maxLength={120} defaultValue={item?.name} placeholder="e.g. AC unit check, rooftop, up to 10 tons" className={inputClass} />
        </Field>
        <Field label="Priced">
          <select name="unit" defaultValue={item?.unit ?? "job"} className={inputClass}>
            {PRICE_UNITS.map((u) => (
              <option key={u} value={u}>{UNIT_LABEL[u]}</option>
            ))}
          </select>
        </Field>
      </div>
    </>
  );
}
