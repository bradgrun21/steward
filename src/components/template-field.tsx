"use client";

import { useState } from "react";
import { MAX_TEMPLATE, preview, templateProblem, type Template } from "@/lib/sms-templates";
import { inputClass } from "./ui";

/** One automatic text: the wording, the blanks it can use, and how it will read. */
export function TemplateField({ template, value, name }: { template: Template; value: string; name: string }) {
  const [text, setText] = useState(value);
  const clean = text.replace(/\s+/g, " ").trim();
  const problem = clean ? templateProblem(template, clean) : null;
  const changed = clean !== "" && clean !== template.text;
  return (
    <div data-template={template.key} className="py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={`t-${template.key}`} className="font-semibold text-slate-900">
          {template.label}
        </label>
        <span className="text-xs font-medium text-slate-500">
          To {template.to.toLowerCase()}
          {changed ? " · your wording" : " · standard wording"}
        </span>
      </div>
      <p className="mt-0.5 text-sm text-slate-600">{template.when}</p>
      <textarea
        id={`t-${template.key}`}
        name={template.key}
        rows={3}
        maxLength={MAX_TEMPLATE + 100}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={`${inputClass} mt-2`}
      />
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
        <span>Blanks you can use:</span>
        {template.fields.map((f) => (
          <button
            key={f.name}
            type="button"
            title={`Adds ${f.means}`}
            onClick={() => setText((t) => `${t}${t && !t.endsWith(" ") ? " " : ""}{${f.name}}`)}
            className="rounded-md border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-slate-800 hover:bg-slate-50"
          >
            {`{${f.name}}`}
          </button>
        ))}
        {changed && (
          <button type="button" data-reset onClick={() => setText(template.text)} className="ml-auto font-medium text-brand hover:underline">
            Back to standard wording
          </button>
        )}
      </div>
      <ul className="mt-1 text-xs text-slate-500">
        {template.fields.map((f) => (
          <li key={f.name}>
            <span className="font-mono">{`{${f.name}}`}</span> is {f.means}
          </li>
        ))}
      </ul>
      {problem ? (
        <p role="alert" className="mt-2 text-sm font-medium text-red-700">
          {problem}
        </p>
      ) : (
        <p data-preview className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800">
          <span className="block text-xs font-medium text-slate-500">How it will read</span>
          {preview(template, clean, name)}
        </p>
      )}
    </div>
  );
}
