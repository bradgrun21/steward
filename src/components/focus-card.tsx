import Link from "next/link";
import { addFocus, removeFocus, toggleFocus } from "@/app/actions/focus";
import { setPin } from "@/app/actions/maps";
import type { FocusItem } from "@/db/schema";
import { formatDateTime } from "@/lib/dates";
import type { MapChoice } from "@/lib/maps";
import { ActionForm, Submit } from "./action-form";
import { Icon } from "./icon";
import { PhotoInput } from "./photo-input";
import { PinPicker } from "./pin-picker";
import { Card, inputClass } from "./ui";

type ListProps = {
  items: FocusItem[];
  timezone: string;
  sources?: Record<string, { id: string; number: number; reporterName: string | null }>;
  maps?: MapChoice[];
};

/** Shared by recurring tasks and the work order checklist dialog. */
export function FocusList({ items, timezone, maps = [], sources = {} }: ListProps) {
  if (!items.length) return null;
  return (
    <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100">
      {items.map((f) => (
        <li key={f.id} className="py-3">
          <div className="flex items-start gap-2">
            <ActionForm action={toggleFocus.bind(null, f.id)}>
              <button
                type="submit"
                aria-label={f.done ? "Mark as not checked" : "Check off as done"}
                className={`mt-0.5 grid h-6 w-6 place-items-center rounded-md border text-sm font-bold relative after:absolute after:-inset-2 ${
                  f.done ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-400 bg-white text-transparent hover:border-brand"
                }`}
              >
                ✓
              </button>
            </ActionForm>
            <div className="min-w-0 flex-1">
              <p className={`whitespace-pre-wrap wrap-anywhere text-sm ${f.done ? "text-slate-400 line-through" : "text-slate-900"}`}>{f.note || "See photo"}</p>
              {f.photos.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {f.photos.map((p) => (
                    <a key={p} href={`/files/${p}`} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/files/${p}`} alt="Focus item photo" loading="lazy" className="h-20 w-20 rounded-lg border border-slate-200 object-cover" />
                    </a>
                  ))}
                </div>
              )}
              <p className="mt-1 text-xs text-slate-500">
                Added {formatDateTime(f.createdAt, timezone)}
                {f.pinMapId && (f.done || !maps.length) && " · On the map"}
              </p>
              {sources[f.id] && (
                <p className="mt-1 text-xs text-slate-500" data-focus-source>
                  From{" "}
                  <Link href={`/work-orders/${sources[f.id].id}`} className="font-medium text-brand hover:underline">
                    work order #{sources[f.id].number}
                  </Link>
                  {sources[f.id].reporterName && `, asked by ${sources[f.id].reporterName}`}. Checking this off closes it.
                </p>
              )}
              {f.vendorDoneAt && !f.done && (
                <p className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                  Vendor says done {formatDateTime(f.vendorDoneAt, timezone)}. Tick the box once you&apos;ve checked it.
                </p>
              )}
            </div>
            <ActionForm action={removeFocus.bind(null, f.id)}>
              <Submit variant="link-danger" className="-mt-2 grid min-h-11 min-w-11 place-items-center rounded-xl text-slate-500! hover:bg-red-50 hover:text-red-700!"
                confirm={sources[f.id] ? "Take this off the visit? The work order goes back to open." : "Remove this focus item?"}>
                <Icon name="trash" className="size-[17px]" /><span className="sr-only">Remove</span>
              </Submit>
            </ActionForm>
          </div>
          {maps.length > 0 && !f.done && (
            <ActionForm key={`${f.pinMapId}|${f.pinX}|${f.pinY}`} action={setPin.bind(null, "focus", f.id)} className="mt-2 sm:ml-8">
              <PinPicker maps={maps} initial={f} saveAction={<Submit variant="secondary">Save pin</Submit>} />
            </ActionForm>
          )}
        </li>
      ))}
    </ul>
  );
}

export function FocusCard({ id, items, maps = [], hint, ...rest }: ListProps & {
  id: string;
  hint: string;
}) {
  return (
    <Card className="p-5">
      <h2 className="font-semibold text-slate-900">Focus items{items.length > 0 && ` (${items.filter((i) => !i.done).length})`}</h2>
      <p className="mt-1 text-sm text-slate-500">{hint}</p>
      <FocusList {...rest} items={items} maps={maps} />
      <ActionForm key={items.length} action={addFocus.bind(null, "task", id)} className="mt-3 space-y-3">
        <textarea name="note" rows={2} maxLength={1000} placeholder="e.g. Weeds along the north fence; trim the hedge by the sign" aria-label="Focus item" className={inputClass} />
        <PinPicker maps={maps} />
        <div className="flex flex-wrap items-center gap-3">
          <PhotoInput name="photos" />
          <Submit variant="secondary">Add focus item</Submit>
        </div>
      </ActionForm>
    </Card>
  );
}
