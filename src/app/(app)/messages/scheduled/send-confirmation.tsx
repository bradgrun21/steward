"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { sendScheduledNow } from "@/app/actions/scheduled-mail";
import { Icon } from "@/components/icon";
import { buttonClass, secondaryButtonClass } from "@/components/ui";
import { useBackLayer } from "@/components/workspace-back";

const Feedback = createContext<(notice: string) => void>(() => {});

// The successful send can remove its row or the last day in the list.
export function ScheduleFeedback({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState("");
  return <Feedback.Provider value={setNotice}>
    {notice && <div className="sticky top-16 z-10 mb-3 flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm text-brand-dark shadow-sm lg:top-18">
      <Icon name="check"/>
      <p role="status" className="flex-1 wrap-anywhere">{notice}</p>
      <button type="button" className="grid size-11 place-items-center" aria-label="Dismiss confirmation" onClick={() => setNotice("")}>
        <Icon name="close"/>
      </button>
    </div>}
    {children}
  </Feedback.Provider>;
}

export const linkButton = "inline-flex min-h-11 items-center justify-center text-sm font-semibold text-brand hover:underline disabled:cursor-default disabled:text-slate-500 disabled:no-underline";
export const editClass = secondaryButtonClass + " min-h-11 px-3! text-brand!";

export function Recipients({ to }: { to: string[] }) {
  return <p className="text-sm leading-relaxed wrap-anywhere"><strong>To </strong>{to.join(", ") || "No recipients available"}</p>;
}

type Props = {
  id: string;
  channel: "email" | "sms";
  expected: string;
  to: string[];
  when: string;
  blocked: boolean;
  close: () => void;
  children: ReactNode;
};

export function SendConfirmation({ id, channel, expected, to, when, blocked, close, children }: Props) {
  const report = useContext(Feedback);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<"sent" | "unknown" | "failed">();
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const label = channel === "sms" ? "text" : "email";
  const current = JSON.stringify([id, channel, expected, to, when]);
  const [reviewed] = useState(current);
  const stale = reviewed !== current;
  const unavailable = blocked || stale || !to.length || !expected || pending || !!result;
  const cancel = () => { if (!pending) close(); };
  useBackLayer(true, cancel);
  useEffect(() => { heading.current?.focus(); }, []);

  function confirm() {
    if (unavailable) return;
    startTransition(async () => {
      report("");
      try {
        const response = await sendScheduledNow(channel, id, expected);
        if (!response.ok) {
          setResult("failed");
          setError(response.error);
          return;
        }
        setResult("sent");
        report(response.notice);
        close();
      } catch {
        setResult("unknown");
        setError("Delivery is unconfirmed. Refresh the schedule and check before trying again.");
      }
    });
  }

  return <section aria-label={"Confirm " + label + " delivery"} data-confirm-send={channel}
    className="mt-2 space-y-2 rounded-xl border border-amber-200 bg-amber-50/50 p-3 sm:p-4"
    onKeyDown={e => { if (e.key === "Escape") cancel(); }}>
    <h3 className="font-semibold tracking-tight" ref={heading} tabIndex={-1}>Send this {label} now?</h3>
    <p className="text-sm text-slate-600">Scheduled for {when}. This sends the saved {label} immediately.</p>
    <Recipients to={to}/>
    {children}
    {error && <p role="alert" className="text-sm font-medium text-red-800">{error}</p>}
    {!error && !result && (stale || blocked || !to.length || !expected) &&
      <p role="alert" className="text-sm text-amber-950">The schedule changed or this delivery is unavailable. Close and review the latest details.</p>}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <button type="button" className={secondaryButtonClass} disabled={pending} onClick={cancel}>{result ? "Close" : "Cancel"}</button>
      {!result && <button type="button" className={buttonClass} disabled={unavailable} onClick={confirm}>
        {pending ? "Sending…" : "Confirm and send " + label}
      </button>}
    </div>
  </section>;
}
