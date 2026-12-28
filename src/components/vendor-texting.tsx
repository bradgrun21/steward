"use client";

import { useState } from "react";
import { Field, inputClass } from "./ui";

const checkbox = "mt-0.5 h-5 w-5 shrink-0";

// Display the actual US text destination, including the country code. The server
// parses the submitted number independently before accepting this approval.
function destination(phone: string) {
  const digits = phone.replace(/\D/g, "");
  const us = digits.length === 10 ? "1" + digits : digits;
  return /^[+(). 0-9-]+$/.test(phone) && /^1\d{10}$/.test(us) ? "+" + us : null;
}

export function VendorTexting({
  initialPhone,
  consentedNumber,
  welcome,
}: {
  initialPhone: string;
  consentedNumber: string | null;
  welcome: string;
}) {
  const [phone, setPhone] = useState(initialPhone);
  const [agreed, setAgreed] = useState(!!consentedNumber);
  const [approved, setApproved] = useState(false);
  const to = destination(phone);
  return (
    <div className="space-y-3">
      <Field label="Phone">
        <input
          name="phone"
          type="tel"
          maxLength={40}
          value={phone}
          className={inputClass}
          onChange={(e) => {
            const next = e.target.value;
            if (destination(next) !== to) setAgreed(false);
            setApproved(false);
            setPhone(next);
          }}
        />
      </Field>
      <label className="flex items-start gap-3 text-sm text-slate-700">
        <input
          type="checkbox"
          name="smsConsent"
          checked={agreed}
          className={checkbox}
          onChange={(e) => {
            setAgreed(e.target.checked);
            setApproved(false);
          }}
        />
        <span>
          This vendor agreed to get job texts at the phone number above.
          <span className="block text-xs text-slate-500">
            Ask them first. They can reply STOP at any time. Message and data rates may apply.
          </span>
        </span>
      </label>
      {agreed && !to && (
        <p role="alert" className="text-sm text-amber-900">
          Enter a US mobile number with area code.
        </p>
      )}
      {agreed && to && to !== consentedNumber && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
          <h3 className="font-semibold">Welcome text to {to}</h3>
          <p className="whitespace-pre-wrap break-words">{welcome}</p>
          <input type="hidden" name="welcomeBody" value={welcome} />
          <label className="flex items-start gap-3 font-medium">
            <input
              type="checkbox"
              name="approveWelcome"
              value={to}
              required
              checked={approved}
              onChange={(e) => setApproved(e.target.checked)}
              className={checkbox}
            />
            I checked the number and approve sending this exact text when I save.
          </label>
          <p className="text-xs text-slate-600">To save without texting, uncheck the vendor consent box.</p>
        </section>
      )}
    </div>
  );
}
