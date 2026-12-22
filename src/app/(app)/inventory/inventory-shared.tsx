import type { Building, Item, Stock } from "@/lib/inventory";
import type { StorageLocation, StoragePlace } from "@/lib/inventory-data";
import { cleanInventoryUnit, MAX_COUNT, stockRows } from "@/lib/inventory";
import { saveItemDetails } from "@/app/actions/inventory";
import { Icon } from "@/components/icon";
import { inputClass } from "@/components/ui";

export type Context = {
  buildings: Building[];
  places: StoragePlace[];
  locations: StorageLocation[];
  reviewer: boolean;
  teach: boolean;
  pinned: string[];
};

export type FormFields = {
  name: string; category: string; notes: string; rows: Stock[]; unit: string;
  purchaseUrls: string[]; usedIn: string[]; replaces: string | null; revision: number;
};

export function fieldsFor(item: Item): FormFields {
  const { name, category, notes, unit, purchaseUrls, usedIn, revision } = item;
  return { name, category, notes, unit: cleanInventoryUnit(unit), purchaseUrls, usedIn, revision, replaces: item.id, rows: stockRows(item) };
}

export function saveFields(form: FormFields, context: Context, photo?: File, remove = false) {
  const { rows, purchaseUrls, ...fields } = form;
  const [first, ...extraStock] = rows.map(r => ({
    ...r, spot: r.spot.trim() || context.places.find(p => p.id === r.storageId)?.name || "",
  }));
  const fd = new FormData();
  fd.set("item", JSON.stringify({ ...first, ...fields, extraStock, purchaseUrls: purchaseUrls.map(url => url.trim()).filter(Boolean) }));
  if (photo) fd.set("photo", photo);
  if (remove) fd.set("removePhoto", "1");
  return saveItemDetails(fd);
}

export const uncertain = "Save unconfirmed. Check your connection and refresh before retrying.";

export function buildingName(context: Context, id: string) {
  const b = context.buildings.find(b => b.id === id);
  return b?.name.replace(/ \(Building \d+\)$/, "") || "";
}

export function direction(context: Context, row: Stock) {
  const place = context.places.find(p => p.id === row.storageId && p.buildingId === row.buildingId);
  return [place?.label, place?.name === row.spot ? "" : row.spot].filter(Boolean).join(" · ");
}

export function locationName(context: Context, id: string) {
  const link = context.locations.find(l => l.id === id);
  return link ? [buildingName(context, link.buildingId), link.room].filter(Boolean).join(" · ") : "";
}

export function photoUrl(item: Item) {
  return "/api/inventory/" + item.id + "/photo?v=" + item.revision;
}

const supplyIcons: Record<string, string> = {
  Batteries: "M5 4h5v17H5z M6.5 2h2 M14 4h5v17h-5z M15.5 2h2 M5 10h5 m4 0h5",
  Lighting: "M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9z M9 20h6 M11 22h2",
  Cleaning: "M6 3h12v3l-4 1v3h-4V6H6z M10 10l-3 5v6h10v-6l-3-5 M10 6l-3 4 M10 16h4",
  Paint: "M4 3h13v6H4z M17 6h4v6h-9v3 M10 15h4v6h-4z",
  Chairs: "M6 12V5q0-2 2-2h8q2 0 2 2v7 M4 12h16v4H4z M6 16v5m12-5v5",
  Tables: "M2 6h20v4H2z M5 10v10m14-10v10 M5 14h14",
  Furniture: "M5 10V7q0-3 3-3h8q3 0 3 3v3 M6 14v-2a2 2 0 0 0-4 0v6h20v-6a2 2 0 0 0-4 0v2z M5 18v2m14-2v2",
  Audio: "M3 9h4l6-5v16l-6-5H3z M16 8q4 4 0 8 M19 5q6 7 0 14",
};

export function Thumbnail({ item, large = false }: { item: Item; large?: boolean }) {
  const style = (large ? "inv-large size-24" : "inv-thumb size-12") + " shrink-0 rounded-xl";
  if (item.hasPhoto) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={photoUrl(item)} loading="lazy" alt={large ? item.name : ""} className={style+" object-cover"}/>;
  }
  const shape = supplyIcons[item.category];
  const size = large ? "size-9" : "size-6";
  return <span data-supply={item.category} className={style+" grid place-items-center bg-brand-soft text-brand"}>
    {shape ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round"
      strokeLinejoin="round" strokeWidth="1.65" aria-hidden="true" className={size}><path d={shape}/></svg> :
      <Icon name={item.category === "Tools" ? "upkeep" : "inventory"} className={size}/>}
  </span>;
}

export function CountEditor({ value, onChange }: { value: number | null; onChange: (n: number | null) => void }) {
  const button = "grid size-11 shrink-0 place-items-center rounded-lg bg-brand-soft text-2xl text-brand disabled:opacity-40";
  return <div className="inv-stepper flex items-center gap-1.5">
    <button type="button" aria-label="Decrease quantity" className={button} disabled={!value}
      onClick={() => onChange(Math.max(0, (value ?? 0) - 1))}>−</button>
    <input className={inputClass+" min-w-0 !px-1 text-center tabular-nums"} type="number" inputMode="numeric"
      aria-label="Quantity on hand" placeholder="—" min={0} max={MAX_COUNT} step={1} value={value ?? ""}
      onChange={e => onChange(e.target.value === "" ? null : Number(e.target.value))}/>
    <button type="button" aria-label="Increase quantity" className={button} disabled={(value ?? 0) >= MAX_COUNT}
      onClick={() => onChange((value ?? 0) + 1)}>+</button>
  </div>;
}

export function UnitEditor({ value, onChange, readOnly = false }: {
  value: string; onChange: (unit: string) => void; readOnly?: boolean;
}) {
  const unit = cleanInventoryUnit(value);
  const error = value.trim() && !unit ? "Enter a word like boxes, or leave it blank." : "";
  return <>
    <label className="block min-w-0 space-y-1 text-sm font-semibold">Counted in
      <input className={inputClass+" !px-2"} placeholder="e.g. boxes" value={value} maxLength={24}
        autoCapitalize="none" autoComplete="off" readOnly={readOnly} aria-invalid={!!error}
        ref={input => { input?.setCustomValidity(error); }}
        onChange={e => onChange(e.target.value)}/>
    </label>
    {error && <p role="alert" className="col-span-2 text-sm text-red-800">{error}</p>}
    {!readOnly && <div className="inv-units col-span-2 grid grid-cols-5 gap-1" role="group" aria-label="Common units">
      {["each", "boxes", "bags", "rolls", "packs"].map(choice => {
        const active = unit.toLowerCase() === choice;
        return <button key={choice} type="button" aria-pressed={active} onClick={() => onChange(active ? "" : choice)}
          className="min-h-11 rounded-lg bg-brand-soft text-[13px] font-semibold text-brand-dark aria-pressed:bg-brand aria-pressed:text-white sm:text-sm">
          {choice}
        </button>;
      })}
    </div>}
  </>;
}
