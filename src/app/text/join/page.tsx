import Link from "next/link";
import { signUpForTexts } from "@/app/actions/text-signup";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, Field, inputClass } from "@/components/ui";
import { LEGAL } from "@/lib/legal";

export const dynamic = "force-dynamic"; // company details come from settings read when the page is opened
export const metadata = { title: "Sign up for text updates" };

// The public sign-up form for job texts. The box is never ticked in advance.
export default function TextJoinPage() {
  const brand = LEGAL.brand;
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-8">
      <p className="text-lg font-bold tracking-tight text-slate-900">{brand}</p>
      <h1 className="mt-3 text-2xl font-bold tracking-tight">Sign up for text updates</h1>
      <p className="mt-1 text-sm text-slate-600">
        Get maintenance and work order updates from {brand} by text: new jobs, visit reminders, schedule changes and status updates.
      </p>
      <Card className="mt-5 p-5">
        <ActionForm action={signUpForTexts} className="space-y-4">
          <Field label="Your name">
            <input name="name" required maxLength={120} autoComplete="name" className={inputClass} />
          </Field>
          <Field label="Company or building (optional)">
            <input name="company" maxLength={120} autoComplete="organization" className={inputClass} />
          </Field>
          <Field label="Mobile number">
            <input
              name="phone"
              type="tel"
              required
              maxLength={40}
              autoComplete="tel"
              placeholder="(956) 555-0100"
              pattern="(\D*\d){10,11}\D*"
              title="Enter your mobile number with area code."
              className={inputClass}
            />
          </Field>
          <label data-sms-consent className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
            <input type="checkbox" name="smsConsent" required className="mt-0.5 h-5 w-5 shrink-0" />
            <span>
              I agree to receive text messages from {brand} about maintenance requests and work orders at the mobile number above. Message
              frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a condition of any
              purchase. See our{" "}
              <Link href="/privacy" target="_blank" className="font-medium text-brand hover:underline">Privacy Policy</Link> and{" "}
              <Link href="/terms" target="_blank" className="font-medium text-brand hover:underline">Terms &amp; Conditions</Link>.
            </span>
          </label>
          {/* Hidden from people; filled in only by spam bots. */}
          <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label>
              Website
              <input name="website" tabIndex={-1} autoComplete="off" />
            </label>
          </div>
          <Submit className="w-full">Sign up for texts</Submit>
        </ActionForm>
      </Card>
      <p className="mt-5 text-xs text-slate-500">
        &copy; {new Date().getFullYear()} {brand}. We do not sell or share your mobile number or opt-in with third parties for marketing.
      </p>
    </main>
  );
}
