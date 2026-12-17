"use client";

import Link from "next/link";
import { useActionState, type ReactNode } from "react";
import { askSteward, type AskState } from "@/app/actions/ask";
import { Mic } from "./mic";
import { Card, buttonClass, inputClass } from "./ui";

const TRY = ["What did we spend on HVAC this year?", "What's open right now and oldest?", "Which unit has cost the most?"];

/** Turns "#123" in an answer into a link to that work order. */
function withLinks(text: string, refs: Record<string, string>): ReactNode[] {
  return text.split(/(#\d+)/g).map((part, i) => {
    const id = part.startsWith("#") ? refs[part.slice(1)] : undefined;
    return id ? (
      <Link key={i} href={`/work-orders/${id}`} className="font-semibold text-brand hover:underline">
        {part}
      </Link>
    ) : (
      part
    );
  });
}

export function AskBox() {
  const [state, action, pending] = useActionState<AskState, FormData>(askSteward, undefined);
  return (
    <div data-ask>
      <Card className="p-4">
        <form action={action}>
          <label htmlFor="ask-question" className="font-semibold text-slate-900">
            Ask Steward
          </label>
          <p className="text-xs text-slate-500">Answers come from your own records. It reads; it never changes anything.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input id="ask-question" name="question" maxLength={1000} required defaultValue={state?.question ?? ""} placeholder={TRY[0]} className={`${inputClass} min-w-0 flex-1`} />
            <Mic targetId="ask-question" />
            <button type="submit" disabled={pending} className={buttonClass}>
              {pending ? "Looking…" : "Ask"}
            </button>
          </div>
        </form>
        {pending && <p className="mt-3 text-sm text-slate-500">Looking through your records…</p>}
        {!pending && state?.error && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
            {state.error}
          </p>
        )}
        {!pending && state?.answer && (
          <div className="mt-3 rounded-lg bg-slate-50 p-3" data-answer>
            <p className="whitespace-pre-wrap text-sm text-slate-800">{withLinks(state.answer, state.refs ?? {})}</p>
            <p className="mt-2 text-xs text-slate-500">Written by AI from your records. Open the work orders to check anything that matters.</p>
          </div>
        )}
        {!state && (
          <p className="mt-2 text-xs text-slate-500">
            Try: {TRY.slice(1).join(" · ")}
          </p>
        )}
      </Card>
    </div>
  );
}
