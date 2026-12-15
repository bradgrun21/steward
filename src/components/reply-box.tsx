"use client";

import { useEffect, useRef, useState } from "react";
import { sendReply } from "@/app/actions/messages";
import { ActionForm, Submit } from "./action-form";

/** The box for typing a text, with one-tap starters above it. */
export function ReplyBox({ phone, name, quick }: { phone: string; name: string; quick: { label: string; text: string }[] }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  return (
    <ActionForm action={sendReply.bind(null, phone)} className="border-t border-slate-200 bg-white p-3">
      {quick.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {quick.map((q) => (
            <button
              key={q.label}
              type="button"
              data-quick={q.label}
              onClick={() => {
                setText(q.text);
                box.current?.focus();
              }}
              className="rounded-full border border-slate-300 bg-white px-3 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50"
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
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={`Text ${name}`}
          placeholder={`Text ${name}...`}
          className="block min-h-[2.75rem] w-full flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 sm:text-sm"
        />
        <Submit>Send</Submit>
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

/** Keeps the newest text in view. */
export function ScrollToEnd({ count }: { count: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pane = ref.current?.parentElement;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [count]);
  return <div ref={ref} />;
}
