"use client";
import { useState } from "react";
import { Field, inputClass } from "./ui";
import { Submit } from "./action-form";
import { FOOTER } from "@/lib/sms-templates";

export function Requester({
  name = "",
  phone = "",
  email = "",
  consent = false,
}: {
  name?: string;
  phone?: string;
  email?: string;
  consent?: boolean;
}) {
  const [number, set] = useState(phone);
  return (
    <fieldset className="space-y-2 rounded-xl bg-slate-50 p-3">
      <legend className="text-sm font-semibold">Requester · optional</legend>
      <Field label="Name">
        <input className={inputClass} name="requester" maxLength={120} defaultValue={name} />
      </Field>
      <Field label="Mobile">
        <input
          className={inputClass}
          type="tel"
          name="phone"
          maxLength={40}
          value={number}
          onChange={(e) => set(e.target.value)}
        />
      </Field>
      <Field label="Email">
        <input className={inputClass} type="email" name="email" maxLength={254} defaultValue={email} />
      </Field>
      <label className="block text-sm">
        <input type="checkbox" name="consent" key={number} defaultChecked={number === phone && consent} /> This
        person agreed to receive text updates about this work order.
      </label>
      <p className="text-xs text-slate-600">Saving sends nothing. Review and send updates from the work order.</p>
    </fieldset>
  );
}
export function Compose({
  phone,
  email,
  sender,
  number,
  attempt,
}: {
  phone: string;
  email: string;
  sender: string;
  number: number;
  attempt: string;
}) {
  const [channel, choose] = useState(phone ? "text" : "email");
  const [body, edit] = useState("");
  const to = channel === "text" ? phone : email;
  const preview = channel === "text" ? sender + ": " + body.trim() + " " + FOOTER : body.trim();
  return (
    <>
      <input type="hidden" name="attempt" value={attempt} />
      <input type="hidden" name="to" value={to} />
      <Field label="Send to">
        <select className={inputClass} name="channel" value={channel} onChange={(e) => choose(e.target.value)}>
          {phone && <option value="text">Text · {phone}</option>}
          {email && <option value="email">Email · {email}</option>}
        </select>
      </Field>
      <div className="flex flex-wrap gap-3 text-sm">
        {["Received", "In progress", "Need details", "Completed"].map((s, i) => (
          <button
            className="st-link"
            type="button"
            key={s}
            onClick={() =>
              edit(
                [
                  "We received your request (#" + number + ").",
                  "We're working on your request (#" + number + ").",
                  "Could you share more details about your request (#" + number + ")?",
                  "We've completed your request (#" + number + ").",
                ][i],
              )
            }
          >
            {s}
          </button>
        ))}
      </div>
      <Field label="Update">
        <textarea
          required
          maxLength={1000}
          className={inputClass}
          rows={3}
          value={body}
          name="body"
          onChange={(e) => edit(e.target.value)}
        />
      </Field>
      {body.trim() && (
        <div className="rounded-xl bg-teal-50 p-3 text-sm wrap-anywhere">
          <b>Preview · {to}</b>
          {channel === "email" && <p>Work order #{number} update</p>}
          <p className="whitespace-pre-wrap">{preview}</p>
        </div>
      )}
      <Submit name="send" value="yes" confirm={"Send this " + channel + " to " + to + " now?"}>
        Send {channel}
      </Submit>
    </>
  );
}
