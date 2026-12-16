import QRCode from "qrcode";
import { CopyButton } from "@/components/copy-button";
import { PrintButton } from "@/components/print-button";
import { Card, Empty, PageHeader } from "@/components/ui";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { locationOptions } from "@/lib/queries";
import { smsConfigured, toE164 } from "@/lib/sms";
import { prettyNumber, signText, smsLink } from "@/lib/text-signs";

export const metadata = { title: "Text-in signs" };

export default async function SignsPage({ searchParams }: { searchParams: Promise<{ id?: string; rooms?: string }> }) {
  const { org } = await requireTab("locations");
  const sp = await searchParams;
  const number = smsConfigured() ? toE164(process.env.TWILIO_PHONE_NUMBER) : null;
  const all = await locationOptions(org.id);
  if (!number) {
    return (
      <>
        <PageHeader title="Text-in signs" back={{ href: "/locations", label: "Locations" }} />
        <Empty title="Texting isn't set up yet">Once the texting number is connected, this page prints a sign for each room.</Empty>
      </>
    );
  }
  // one room or building, a building with its rooms, or everything
  const one = sp.id && isUuid(sp.id) ? all.find((l) => l.id === sp.id) : undefined;
  const places = one ? (sp.rooms ? all.filter((l) => l.id === one.id || l.parentId === one.id) : [one]) : all;
  const page = `${await baseUrl()}/txt`;
  const [flyer, signs] = await Promise.all([
    QRCode.toDataURL(page, { margin: 1, width: 480 }),
    Promise.all(places.map(async (l) => ({ l, qr: await QRCode.toDataURL(smsLink(number, signText(l.label, l.id)), { margin: 1, width: 360 }) }))),
  ]);

  return (
    <>
      <PageHeader
        title="Text-in signs"
        subtitle="Scanning a sign opens a new text to the maintenance number with the room already filled in."
        back={one ? { href: `/locations/${one.id}`, label: one.name } : { href: "/locations", label: "Locations" }}
        action={<PrintButton />}
      />
      {!one && (
        <Card className="no-print mb-6 p-5">
          <div data-share className="flex flex-wrap items-center gap-5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={flyer} alt="QR code for the page with the text and save-contact buttons" className="h-32 w-32 shrink-0" />
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold text-slate-900">For an email or a flyer</h2>
              <p className="mt-1 text-sm text-slate-600">
                This link opens a page with two buttons: text {prettyNumber(number)}, and save it to contacts. Send it to a team once so the number is in their phones.
              </p>
              <p className="mt-2 break-all font-mono text-sm text-slate-800">{page}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <CopyButton text={page} />
                <CopyButton text={`To report a maintenance problem, text ${prettyNumber(number)} with what is wrong and where, and a photo if you can. Save the number to your phone here: ${page}`} label="Copy a message to send" />
              </div>
            </div>
          </div>
        </Card>
      )}
      {signs.length === 0 ? (
        <Empty title="No rooms or buildings yet">Add them under Locations and their signs show here.</Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-2 print:gap-3">
          {signs.map(({ l, qr }) => (
            <div key={l.id} data-sign={l.label} className="break-inside-avoid rounded-xl border border-slate-300 bg-white p-5 text-center">
              <p className="text-lg font-bold leading-tight text-slate-900">Something need fixing?</p>
              <p className="mt-1 text-sm text-slate-600">Scan and text us what is wrong.</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt={`QR code that opens a text about ${l.label}`} className="mx-auto mt-3 h-44 w-44" />
              <p className="mt-2 font-semibold text-slate-900">{l.label}</p>
              <p className="mt-1 text-sm text-slate-600">
                Or text <span className="font-semibold text-slate-900">{prettyNumber(number)}</span>
              </p>
              <p className="mt-2 text-[10px] leading-tight text-slate-500">{org.name}. Message and data rates may apply. Reply STOP to opt out.</p>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
