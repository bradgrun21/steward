"use client";
import { useState } from "react";
import { Field, inputClass } from "./ui";
const types = [
  "Setup",
  "Tables & chairs",
  "Doors & access",
  "AC & temperature",
  "Coffee & water",
  "Audio & video",
  "Signage",
  "Parking",
  "Supplies",
  "Staff support",
  "Cleaning",
  "Teardown",
  "Lockup",
  "Follow-up",
];
export function EventType({
  initial,
  after = false,
  fixed = false,
}: {
  initial?: string | null;
  after?: boolean;
  fixed?: boolean;
}) {
  const [kind, set] = useState(
    initial && !types.includes(initial) ? "Other" : initial || (after ? "Teardown" : "Setup"),
  );
  const [late, change] = useState(after);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Task type">
        <select
          className={inputClass}
          value={kind}
          onChange={(e) => {
            const value = e.target.value;
            set(value);
            if (!fixed) change(["Teardown", "Lockup", "Follow-up", "Cleaning"].includes(value));
          }}
        >
          {[...types, "Other"].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </Field>
      {kind === "Other" ? (
        <Field label="Custom type">
          <input
            className={inputClass}
            name="category"
            required
            maxLength={60}
            defaultValue={initial && !types.includes(initial) ? initial : ""}
          />
        </Field>
      ) : (
        <input type="hidden" name="category" value={kind} />
      )}
      {fixed ? (
        <input type="hidden" name="phase" value={after ? "teardown" : "setup"} />
      ) : (
        <Field label="Checklist">
          <select
            name="phase"
            className={inputClass}
            value={late ? "teardown" : "setup"}
            onChange={(e) => change(e.target.value === "teardown")}
          >
            <option value="setup">Before event · readiness</option>
            <option value="teardown">After event · reset</option>
          </select>
        </Field>
      )}
    </div>
  );
}
