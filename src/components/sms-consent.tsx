"use client";

import Link from "next/link";

/**
 * The box a person ticks to agree to text messages. Never ticked for them,
 * and never required. The wording is what phone carriers look for. While it
 * is ticked, the form's phone field must hold a full number, checked in the
 * browser so nothing typed is lost.
 */
export function SmsConsent({ brand, phoneField, lead, defaultChecked = false }: { brand: string; phoneField: string; lead?: string; defaultChecked?: boolean }) {
  function sync(box: HTMLInputElement) {
    const field = box.form?.elements.namedItem(phoneField);
    if (!(field instanceof HTMLInputElement)) return;
    field.required = box.checked;
    if (box.checked) {
      field.pattern = "(\\D*\\d){10,}\\D*";
      field.title = "Enter your mobile number with area code, or untick the text message box.";
    } else {
      field.removeAttribute("pattern");
      field.removeAttribute("title");
    }
  }
  return (
    <label data-sms-consent className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
      <input type="checkbox" name="smsConsent" defaultChecked={defaultChecked} onChange={(e) => sync(e.currentTarget)} className="mt-0.5 h-5 w-5 shrink-0" />
      <span>
        {lead ?? `I agree to receive text messages from ${brand} about maintenance requests and work orders at the mobile number above.`}{" "}
        Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is not a condition of any
        purchase. See our{" "}
        <Link href="/privacy" target="_blank" className="font-medium text-brand hover:underline">Privacy Policy</Link> and{" "}
        <Link href="/terms" target="_blank" className="font-medium text-brand hover:underline">Terms &amp; Conditions</Link>.
      </span>
    </label>
  );
}
