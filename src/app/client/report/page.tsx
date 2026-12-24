import { clientReport } from "@/app/actions/client";
import { ActionForm, Submit } from "@/components/action-form";
import { LocationOptions } from "@/components/location-options";
import { PhotoInput } from "@/components/photo-input";
import { Card, Field, PageHeader, inputClass } from "@/components/ui";
import { requireClient } from "@/lib/auth";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Report a problem" };

export default async function ClientReport() {
  const { org } = await requireClient();
  const locations = await locationOptions(org.id);
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Report a problem" subtitle="It goes straight to the facilities team." />
      <Card className="p-5">
        <ActionForm action={clientReport} className="space-y-4">
          <Field label="What's wrong?">
            <input name="title" required maxLength={200} placeholder="e.g. Walk-in cooler isn't holding temperature" className={inputClass} />
          </Field>
          <Field label="Where is it?">
            {locations.length ? (
              <select name="locationId" defaultValue="" className={inputClass}>
                <option value="">Choose a place (optional)</option>
                <LocationOptions locations={locations} />
              </select>
            ) : (
              <input name="where" maxLength={200} placeholder="Building and room" className={inputClass} />
            )}
          </Field>
          <Field label="How soon?">
            <select name="priority" defaultValue="normal" className={inputClass}>
              <option value="normal">The next few days is fine</option>
              <option value="urgent">Urgent: it&apos;s unsafe, or we can&apos;t work</option>
            </select>
          </Field>
          <Field label="Anything else we should know?">
            <textarea name="description" rows={3} maxLength={3000} className={inputClass} />
          </Field>
          <PhotoInput name="photos" label="Add photos" />
          <Submit className="w-full">Send report</Submit>
        </ActionForm>
      </Card>
    </div>
  );
}
