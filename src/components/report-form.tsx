import Link from "next/link";
import { submitReport } from "@/app/actions/public";
import type { LocationOption } from "@/lib/queries";
import { ActionForm, Submit } from "./action-form";
import { LEGAL } from "@/lib/legal";
import { PhotoInput } from "./photo-input";
import { SmsConsent } from "./sms-consent";
import { Card, Field, inputClass } from "./ui";
import { LocationOptions } from "./location-options";
import { Icon } from "./icon";

export function ReportForm({
  orgName,
  orgSlug,
  locations,
  asset,
  guides,
}: {
  orgName: string;
  orgSlug: string;
  locations: LocationOption[];
  asset?: { code: string; name: string; location?: string };
  guides?: string;
}) {
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-8">
      <p className="text-sm font-medium text-slate-500">{orgName}</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">Report a problem</h1>
      <p className="mt-1 text-sm text-slate-600">It goes straight to the facilities team.</p>
      <Card className="mt-5 p-5">
        <ActionForm action={submitReport.bind(null, orgSlug)} className="space-y-4">
          {asset && (
            <div className="rounded-lg bg-brand-soft px-3 py-2 text-sm">
              <p className="font-semibold text-brand-dark">{asset.name}</p>
              {asset.location && <p className="text-slate-600">{asset.location}</p>}
              {guides && (
                <Link href={guides} prefetch={false} className="mt-2 flex min-h-12 items-center gap-3 rounded-lg bg-brand px-3 py-2 text-white hover:bg-brand-dark">
                  <Icon name="list" />
                  <span><strong className="block">Equipment guides</strong>Troubleshoot or teach Steward</span>
                  <Icon name="down" className="ml-auto size-4 -rotate-90" />
                </Link>
              )}
              <input type="hidden" name="assetCode" value={asset.code} />
            </div>
          )}
          <Field label="What's wrong?">
            <input name="title" required maxLength={200} placeholder="e.g. Toilet running in the lobby restroom" className={inputClass} />
          </Field>
          {!asset &&
            (locations.length > 0 ? (
              <Field label="Where is it?">
                <select name="locationId" defaultValue="" className={inputClass}>
                  <option value="">Choose a place (optional)</option>
                  <LocationOptions locations={locations} />
                </select>
              </Field>
            ) : (
              <Field label="Where is it?">
                <input name="where" maxLength={200} placeholder="Building and room" className={inputClass} />
              </Field>
            ))}
          <Field label="Anything else we should know?">
            <textarea name="description" rows={3} className={inputClass} />
          </Field>
          <PhotoInput name="photos" label="Add a photo" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Your name (optional)">
              <input name="reporterName" maxLength={120} autoComplete="name" className={inputClass} />
            </Field>
            <Field label="Mobile number or email (optional)" hint="Only if we may follow up.">
              <input name="reporterContact" maxLength={200} className={inputClass} />
            </Field>
          </div>
          <SmsConsent brand={LEGAL.brand} phoneField="reporterContact" lead={`Text me updates about this request. I agree to receive text messages from ${LEGAL.brand} at the mobile number above.`} />
          {/* Hidden from people; filled in only by spam bots. */}
          <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label>
              Website
              <input name="website" tabIndex={-1} autoComplete="off" />
            </label>
          </div>
          <Submit className="w-full">Send report</Submit>
        </ActionForm>
      </Card>
      <p className="mt-5 text-xs text-slate-500">
        Maintenance for {orgName} is managed by {LEGAL.brand}. &copy; {new Date().getFullYear()} {LEGAL.brand}.{" "}
        <a href="/privacy" className="hover:underline">Privacy Policy</a> · <a href="/terms" className="hover:underline">Terms &amp; Conditions</a>
      </p>
    </main>
  );
}
