import { GroupSummary } from "@/components/nested-list";
import Link from "next/link";
import { decideItem, removeItem, reopenItem } from "@/app/actions/walkthroughs";
import type { WalkthroughItem } from "@/db/schema";
import type { MapChoice } from "@/lib/maps";
import { ASSET_CATEGORIES, PRIORITIES, PRIORITY_LABEL } from "@/lib/constants";
import { ACTIONS, ACTION_HINT, ACTION_LABEL, ACTION_STYLE, titleFrom } from "@/lib/walkthroughs";
import { ActionForm, Submit } from "./action-form";
import { PinPicker } from "./pin-picker";
import { Card, Field, inputClass } from "./ui";

export function ActionBadge({ action }: { action: WalkthroughItem["action"] }) {
  if (!action) return <span className="inline-flex rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-300">To decide</span>;
  const s = ACTION_STYLE[action];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${s.style}`}>
      <span aria-hidden>{s.icon}</span>
      {ACTION_LABEL[action]}
    </span>
  );
}

export function Photos({ photos, size = "h-24 w-24" }: { photos: string[]; size?: string }) {
  if (!photos.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {photos.map((p) => (
        <a key={p} href={`/files/${p}`} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/files/${p}`} alt="Walkthrough photo" loading="lazy" className={`${size} rounded-lg border border-slate-200 object-cover`} />
        </a>
      ))}
    </div>
  );
}

export function WalkItem({
  item,
  number,
  room,
  rooms,
  team,
  workOrder,
  walkName,
  visits = [],
  maps = [],
  trades = ASSET_CATEGORIES,
}: {
  trades?: string[];
  item: WalkthroughItem;
  number: number;
  room?: string;
  rooms: { id: string; label: string }[];
  team: { id: string; name: string }[];
  workOrder?: { id: string; number: number; title: string } | null;
  walkName?: string;
  /** recurring vendor visits an item can be added to */
  visits?: { id: string; title: string }[];
  maps?: MapChoice[];
}) {
  const visit = item.pmTaskId ? visits.find((v) => v.id === item.pmTaskId) : null;
  const actions = ACTIONS.filter((a) => a !== "visit" || visits.length > 0);
  return (
    <Card className="p-4" >
      <div id={`item-${item.id}`} className="flex items-start justify-between gap-3">
        <p className="text-sm text-slate-500">
          <span className="font-semibold text-slate-900">Item {number}</span>
          {room && <> · {room}</>}
          {walkName && <> · {walkName}</>}
        </p>
        <ActionBadge action={item.action} />
      </div>
      <div className="mt-3">
        <Photos photos={item.photos} />
      </div>

      {item.action ? (
        <>
          {item.note && <p className="mt-3 whitespace-pre-wrap text-sm text-slate-800">{item.note}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
            {workOrder ? (
              <Link href={`/work-orders/${workOrder.id}`} className="font-medium text-brand hover:underline">
                Work order #{workOrder.number}: {workOrder.title}
              </Link>
            ) : item.action === "visit" ? (
              item.pmTaskId ? (
                <Link href={`/maintenance/${item.pmTaskId}`} className="font-medium text-brand hover:underline">
                  On the list for: {visit?.title ?? "a recurring visit"}
                </Link>
              ) : (
                <span className="text-slate-500">Added to a visit list</span>
              )
            ) : (
              <ActionForm action={reopenItem.bind(null, item.id)}>
                <Submit variant="secondary" className="!px-3 !py-1.5">Decide again</Submit>
              </ActionForm>
            )}
          </div>
        </>
      ) : (
        <ActionForm action={decideItem.bind(null, item.id)} className="mt-3 space-y-3">
          <Field label="Description">
            <textarea name="note" rows={2} maxLength={2000} defaultValue={item.note ?? ""} placeholder="What needs to happen?" className={inputClass} />
          </Field>
          <details>
            <GroupSummary compact icon="work" title="Title, room, trade, priority, who" />
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Work order title" hint="Blank uses the first line of the description." className="sm:col-span-2">
                <input name="title" maxLength={200} defaultValue={item.title || titleFrom(item.note, "")} className={inputClass} />
              </Field>
              <Field label="Room">
                <select name="locationId" defaultValue={item.locationId ?? ""} className={inputClass}>
                  <option value="">Not set</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Trade">
                <select name="category" defaultValue={item.category ?? ""} className={inputClass}>
                  <option value="">Not set</option>
                  {trades.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Priority">
                <select name="priority" defaultValue={item.priority} className={inputClass}>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
                  ))}
                </select>
              </Field>
              <Field label="Due date">
                <input type="date" name="dueDate" defaultValue={item.dueDate ?? ""} className={inputClass}/>
              </Field>
              <Field label="In house: who does it">
                <select name="assignedToId" defaultValue={item.assignedToId ?? ""} className={inputClass}>
                  <option value="">Me</option>
                  {team.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </Field>
            </div>
          </details>
          <PinPicker maps={maps} />
          {visits.length > 0 && (
            <Field label="Visit list" hint="Used when you tap “Visit list”: the item goes to that vendor for their next visit.">
              <select name="visitTaskId" defaultValue={visits[0].id} className={inputClass}>
                {visits.map((v) => (
                  <option key={v.id} value={v.id}>{v.title}</option>
                ))}
              </select>
            </Field>
          )}
          <div className={`grid grid-cols-2 gap-2 ${actions.length > 4 ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
            {actions.map((a) => (
              <Submit
                key={a}
                variant="secondary"
                confirm={a === "work_order" ? "Create a vendor work order? This may notify a vendor immediately." : undefined}
                name="action"
                value={a}
                className="!block !px-2 !py-2 text-left hover:border-brand"
              >
                <span className="block text-sm font-semibold text-slate-900">
                  <span aria-hidden className="mr-1">{ACTION_STYLE[a].icon}</span>
                  {ACTION_LABEL[a]}
                </span>
                <span className="block text-xs font-normal text-slate-500">{ACTION_HINT[a]}</span>
              </Submit>
            ))}
          </div>
        </ActionForm>
      )}
      {!workOrder && item.action !== "visit" && (
        <div className="mt-2 text-right">
          <ActionForm action={removeItem.bind(null, item.id)}>
            <Submit variant="link-danger" confirm="Remove this item and its photos from the walkthrough?">Remove</Submit>
          </ActionForm>
        </div>
      )}
    </Card>
  );
}
