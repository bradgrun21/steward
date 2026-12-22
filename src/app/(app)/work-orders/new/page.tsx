import { getDb } from "@/db";
import { guideTargets, listGuides } from "@/lib/guide-data";
import { handoff } from "@/lib/guides";
import { inventoryScope } from "@/lib/inventory";
import { verifiedInventory } from "@/lib/inventory-data";
import { createWorkOrderAction } from "@/app/actions/work-orders";
import { ActionForm, Submit } from "@/components/action-form";
import { PhotoInput } from "@/components/photo-input";
import { PinPicker } from "@/components/pin-picker";
import { Card, Field, PageHeader, inputClass } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { tradesFor, PRIORITIES, PRIORITY_LABEL } from "@/lib/constants";
import { listMaps } from "@/lib/maps";
import { assetOptions, locationOptions, teamOptions } from "@/lib/queries";
import { LocationOptions } from "@/components/location-options";

export const metadata = { title: "New work order" };

export default async function NewWorkOrder({
  searchParams,
}: {
  searchParams: Promise<{ asset?: string; title?: string; guide?: string; step?: string }>;
}) {
  const session = await requireTab("work-orders");
  const { org } = session;
  const [locs, team, assetList, sp, maps] = await Promise.all([
    locationOptions(org.id),
    teamOptions(org.id),
    assetOptions(org.id),
    searchParams,
    listMaps(org.id),
  ]);
  // Resolve the source afresh. No staff notes or equipment names travel in the URL.
  const db = await getDb();
  const gate = sp.guide && await verifiedInventory(db, inventoryScope(session));
  const [source] = gate ? await listGuides(db, gate, await guideTargets(db, gate), sp.guide) : [];
  const guide = source?.state === "approved" ? source : undefined;
  const followUp = guide && handoff(guide, Number(sp.step));
  const assetId = guide ? (guide.target.type === "asset" ? guide.target.id : undefined) : sp.asset;
  const preset = assetList.find((a) => a.id === assetId);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="New work order" back={{ href: "/work-orders", label: "Work orders" }} />
      {sp.guide && !guide && <p className="mb-3">The guide is no longer available. Enter the details here.</p>}
      <Card className="p-5">
        <ActionForm action={createWorkOrderAction} className="space-y-4">
          <Field label="What needs doing?">
            <input
              name="title"
              required
              maxLength={200}
              defaultValue={followUp?.title ?? (typeof sp.title === "string" ? sp.title.slice(0, 200) : "")}
              placeholder="e.g. Leak under the kitchen sink"
              className={inputClass}
            />
          </Field>
          <Field label="Details">
            <textarea id="wo-description" name="description" defaultValue={followUp?.details} rows={followUp ? 5 : 2} className={inputClass} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Location">
              <select name="locationId" defaultValue={guide?.target.locationId ?? preset?.locationId ?? ""} className={inputClass}>
                <option value="">Not set</option>
                <LocationOptions locations={locs} />
              </select>
            </Field>
            <Field label="Priority">
              <select name="priority" defaultValue="normal" className={inputClass}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Assign to">
              <select name="assignedToId" defaultValue="" className={inputClass}>
                <option value="">Unassigned</option>
                {team.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Due date">
              <input name="dueDate" type="date" className={inputClass} />
            </Field>
          </div>
          <PhotoInput name="photos" />
          <details open={!!preset} className="border-y border-slate-200 py-3">
            <summary className="py-1 font-semibold text-brand">
              {maps.length ? "Equipment, trade and map" : "Equipment and trade"}
            </summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field label="Equipment">
                <select name="assetId" defaultValue={preset?.id ?? ""} className={inputClass}>
                  <option value="">None</option>
                  {assetList.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Trade" hint="Automatic uses the equipment category.">
                <select name="category" defaultValue="" className={inputClass}>
                  <option value="">Automatic</option>
                  {tradesFor(org).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            </div>
            <PinPicker maps={maps} />
          </details>
          <div>
            <Submit>Create work order</Submit>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}
