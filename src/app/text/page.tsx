import Link from "next/link";
import QRCode from "qrcode";
import { PrintButton } from "@/components/print-button";
import { baseUrl } from "@/lib/base-url";
import { LEGAL } from "@/lib/legal";

export const dynamic = "force-dynamic"; // the address in the QR code comes from the request
export const metadata = { title: "Text updates" };

// The page to print or share: a QR code that opens the text sign-up form.
export default async function TextPosterPage() {
  const url = `${await baseUrl()}/text/join`;
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 480 });
  return (
    <main className="mx-auto w-full max-w-xl px-5 py-10 text-center">
      <p className="text-lg font-bold tracking-tight text-slate-900">{LEGAL.brand}</p>
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Get work order updates by text</h1>
        <p className="mt-2 text-slate-600">
          Scan to sign up for maintenance text messages from {LEGAL.brand}.
        </p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr} alt={`QR code that opens the text sign-up form at ${url}`} className="mx-auto mt-6 h-60 w-60" />
        <p className="mt-2 text-sm text-slate-600">
          Or go to{" "}
          <Link href="/text/join" className="font-semibold text-brand hover:underline">
            {url.replace(/^https?:\/\//, "")}
          </Link>
        </p>
        <ul className="mx-auto mt-6 max-w-sm space-y-1.5 text-left text-slate-700">
          <li>• New work orders and job details for vendors and technicians</li>
          <li>• Visit reminders and schedule changes</li>
          <li>• Status updates on maintenance requests</li>
          <li>• Message frequency varies, usually a few texts per job</li>
          <li>• Cancel anytime: reply STOP</li>
        </ul>
        <p className="mt-6 text-xs leading-relaxed text-slate-500">
          The QR code opens a sign-up form where you enter your mobile number and agree to receive text messages from {LEGAL.brand}. No marketing
          messages. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a condition of any purchase.
        </p>
      </div>
      <p className="mt-5 flex items-center justify-center gap-5 text-sm">
        <Link href="/privacy" className="font-medium text-brand hover:underline">Privacy Policy</Link>
        <Link href="/terms" className="font-medium text-brand hover:underline">Terms &amp; Conditions</Link>
        <span className="no-print"><PrintButton /></span>
      </p>
      <p className="mt-4 text-xs text-slate-500">&copy; {new Date().getFullYear()} {LEGAL.brand}</p>
    </main>
  );
}
