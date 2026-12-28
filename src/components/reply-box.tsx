"use client";

import { useEffect, useRef, useState } from "react";
import { sendReply } from "@/app/actions/messages";
import { ActionForm, Submit } from "./action-form";

/** The box for typing a text, with one-tap starters above it. */
export function ReplyBox({ phone, name, quick }: { phone: string; name: string; quick: { label: string; text: string }[] }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  return (
    <ActionForm action={sendReply.bind(null, phone)} className="max-h-[52%] shrink-0 overflow-y-auto border-t border-slate-200 bg-white px-3 py-2">
      {quick.length > 0 && (
        <div className="mb-2 flex gap-1.5 overflow-x-auto">
          {quick.map((q) => (
            <button
              key={q.label}
              type="button"
              data-quick={q.label}
              onClick={() => {
                setText(q.text);
                box.current?.focus();
              }}
              className="shrink-0 rounded-full border border-slate-300 bg-white px-3 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {q.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2">
        <textarea
          ref={box}
          name="body"
          required
          maxLength={1000}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={`Text ${name}`}
          placeholder={`Text ${name}...`}
          className="block min-h-[2.75rem] max-h-28 w-full flex-1 rounded-2xl [field-sizing:content] border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 sm:text-sm"
        />
        <Submit className="rounded-2xl">Send</Submit>
      </div>
      <p className="mt-1 text-xs text-slate-500">Job messages only. Don&apos;t text door or alarm codes.</p>
      <ClearOnSent onSent={() => setText("")} />
    </ActionForm>
  );
}

/** Empties the box once the form reports the text went out. */
function ClearOnSent({ onSent }: { onSent: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const watch = new MutationObserver(() => {
      if (form.querySelector("p[role=status]")) onSent();
    });
    watch.observe(form, { childList: true });
    return () => watch.disconnect();
  }, [onSent]);
  return <span ref={ref} hidden />;
}
