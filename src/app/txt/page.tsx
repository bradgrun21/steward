import Link from "next/link";
import { notFound } from "next/navigation";
import { LEGAL } from "@/lib/legal";
import { smsConfigured, toE164 } from "@/lib/sms";
import { prettyNumber, smsLink } from "@/lib/text-signs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Text a maintenance problem" };

// Where a flyer's QR code or a link in an email lands: one button to text a
// problem in, one to save the number as a contact.
export default async function TextUsPage() {
  const number = smsConfigured() ? toE164(process.env.TWILIO_PHONE_NUMBER) : null;
  if (!number) notFound();
  return (
    <main className="mx-auto w-full max-w-md px-5 py-10 text-center">
      <p className="text-lg font-bold tracking-tight text-slate-900">{LEGAL.brand}</p>
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Text a maintenance problem</h1>
        <p className="mt-2 text-slate-600">Say what is wrong and where, and add a photo if you can. You get a work order number back.</p>
        <a href={smsLink(number)} data-text-us className="mt-6 block rounded-xl bg-brand px-5 py-4 text-lg font-semibold text-white hover:bg-brand-dark">
          Text {prettyNumber(number)}
        </a>
        <a href="/txt/contact.vcf" data-save-contact className="mt-3 block rounded-xl border border-slate-300 bg-white px-5 py-4 text-lg font-semibold text-slate-800 hover:bg-slate-50">
          Save to contacts
        </a>
        <p className="mt-5 text-xs leading-relaxed text-slate-500">
          Replies are about your request only. Message and data rates may apply. Reply STOP to opt out or HELP for help.
        </p>
      </div>
      <p className="mt-5 flex items-center justify-center gap-5 text-sm">
        <Link href="/privacy" className="font-medium text-brand hover:underline">Privacy Policy</Link>
        <Link href="/terms" className="font-medium text-brand hover:underline">Terms &amp; Conditions</Link>
      </p>
      <p className="mt-4 text-xs text-slate-500">&copy; {new Date().getFullYear()} {LEGAL.brand}</p>
    </main>
  );
}
