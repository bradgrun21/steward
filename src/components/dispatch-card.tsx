import Link from "next/link";
import { dispatchAction, recallDispatch } from "@/app/actions/vendors";
import { remindNow } from "@/app/actions/focus";
import type { Organization, Vendor, WorkOrder } from "@/db/schema";
import { formatSchedule } from "@/lib/dates";
import { vendorLink, vendorMessage, type VendorMatch } from "@/lib/dispatch";
import { ActionForm, Submit } from "./action-form";
import { CopyButton } from "./copy-button";
import { Card, Detail, Field, inputClass, secondaryButtonClass } from "./ui";

const VENDOR_STATUS = {
  sent: { label: "Waiting for vendor", style: "bg-sky-100 text-sky-800" },
  accepted: { label: "Scheduled", style: "bg-amber-100 text-amber-800" },
  declined: { label: "Declined", style: "bg-red-100 text-red-800" },
  completed: { label: "Ready for review", style: "bg-emerald-100 text-emerald-800" },
} as const;

export function DispatchCard({
  org,
  wo,
  vendor,
  options,
  base,
  emailOn,
  textOn,
}: {
  org: Organization;
  wo: WorkOrder;
  vendor: Vendor | null;
  options: VendorMatch[];
  base: string;
  emailOn: boolean;
  textOn: boolean;
}) {
  const closed = wo.status === "done" || wo.status === "cancelled";
  const link = wo.vendorToken ? vendorLink(base, wo.vendorToken) : null;
  const msg = link ? vendorMessage(org, wo, link) : null;
  const state = wo.vendorStatus ? VENDOR_STATUS[wo.vendorStatus] : null;
  const over = wo.invoiceAmount !== null && wo.nte !== null && wo.invoiceAmount > wo.nte;

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-900">Vendor</h2>
        {state && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${state.style}`}>{state.label}</span>}
      </div>

      {vendor && (
        <div className="mt-3 space-y-3">
          <dl className="space-y-3">
            <Detail label="Sent to">
              <Link href={`/vendors/${vendor.id}`} className="font-medium text-brand hover:underline">{vendor.name}</Link>
              {vendor.phone && <span className="block text-slate-600">{vendor.phone}</span>}
            </Detail>
            {wo.scheduledFor && <Detail label="On site">{formatSchedule(wo.scheduledFor)}</Detail>}
            {wo.nte !== null && <Detail label="Not to exceed">${wo.nte.toLocaleString("en-US")}</Detail>}
            {wo.invoiceAmount !== null && (
              <Detail label="Billed">
                <span className={over ? "font-semibold text-red-700" : ""}>
                  ${wo.invoiceAmount.toLocaleString("en-US")}
                  {over && " (over the limit)"}
                </span>
              </Detail>
            )}
            {wo.vendorNotes && <Detail label="Vendor's notes"><span className="whitespace-pre-wrap">{wo.vendorNotes}</span></Detail>}
          </dl>
          {wo.vendorStatus === "completed" && !closed && (
            <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              Check the work, then set the status to Done to close this out.
            </p>
          )}
          {link && msg && !closed && wo.vendorStatus !== "completed" && (
            <div className="border-t border-slate-100 pt-3">
              <p className="mb-2 text-xs text-slate-500">
                {textOn && vendor.smsConsentAt && vendor.phone
                  ? `The link was ${emailOn && vendor.email ? "emailed and texted" : "texted"}. You can also send it yourself:`
                  : emailOn && vendor.email
                  ? "The link was emailed. You can also send it yourself:"
                  : "Send the vendor their link. It needs no login:"}
              </p>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={link} />
                {vendor.email && (
                  <a
                    className={secondaryButtonClass}
                    href={`mailto:${vendor.email}?subject=${encodeURIComponent(msg.subject)}&body=${encodeURIComponent(msg.text)}`}
                  >
                    Email it
                  </a>
                )}
              </div>
            </div>
          )}
          {link && !closed && (
            <ActionForm action={remindNow.bind(null, wo.id)}>
              <Submit variant="secondary" confirm={`Send ${vendor.name} the summary and focus items now?`}>
                Send summary to vendor now
              </Submit>
            </ActionForm>
          )}
          {!closed && (
            <ActionForm action={recallDispatch.bind(null, wo.id)}>
              <Submit variant="link-danger" confirm="Recall this job? The vendor's link will stop working.">
                {wo.vendorStatus === "declined" ? "Clear and choose another vendor" : "Recall from vendor"}
              </Submit>
            </ActionForm>
          )}
        </div>
      )}

      {!vendor && !closed && (
        options.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">
            <Link href="/vendors/new" className="font-medium text-brand hover:underline">Add a vendor</Link> to send work out.
          </p>
        ) : (
          <ActionForm action={dispatchAction.bind(null, wo.id)} className="mt-3 space-y-3">
            <Field
              label="Send to"
              hint={
                options[0].suggested
                  ? "Suggested vendors match this job's trade and site."
                  : wo.category
                    ? `No vendor is set up for ${wo.category} at this site.`
                    : "Set a trade on this work order to get suggestions."
              }
            >
              <select name="vendorId" defaultValue={options[0].suggested ? options[0].id : ""} required className={inputClass}>
                <option value="" disabled>Choose a vendor</option>
                {options.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {v.suggested ? " (suggested)" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Not to exceed ($)" hint="The vendor must ask before going over this.">
              <input name="nte" inputMode="numeric" defaultValue={org.defaultNte ?? ""} className={inputClass} />
            </Field>
            <Submit className="w-full">Send to vendor</Submit>
          </ActionForm>
        )
      )}
      {!vendor && closed && <p className="mt-2 text-sm text-slate-500">Handled without a vendor.</p>}
    </Card>
  );
}
