"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import type { Activity, IntakeEntry } from "@/lib/invoice-activity";
import { retryIntake } from "@/app/actions/invoice-upload";

export function InvoiceActivity({
  orgId,
  initial,
  openDraft,
}: {
  orgId: string;
  initial: Activity;
  openDraft: (id: string) => void;
}) {
  const router = useRouter();
  const [activity, setActivity] = useState(initial);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const revision = useRef(initial.version);
  const check = useRef<() => void>(() => {});
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>,
      fastUntil = Date.now() + 120000;
    let stopped = false,
      inFlight = false;
    const poll = async () => {
      if (stopped || inFlight || document.hidden) return;
      inFlight = true;
      clearTimeout(timer);
      try {
        const res = await fetch("/invoices/activity?org=" + orgId, { cache: "no-store" });
        if (!res.ok) throw Error();
        const next: Activity = await res.json();
        if (stopped) return;
        if (next.incoming || next.entries.some((r) => r.status === "Processing" || r.status === "Received"))
          fastUntil = Date.now() + 120000;
        setActivity(next);
        setError("");
        if (revision.current !== next.version) {
          revision.current = next.version;
          router.refresh();
        }
      } catch {
        if (!stopped) setError("Updates paused. Check your connection. Retrying…");
      } finally {
        inFlight = false;
        if (!stopped) timer = setTimeout(poll, Date.now() < fastUntil ? 4000 : 15000);
      }
    };
    const resume = () => {
      fastUntil = Date.now() + 120000;
      void poll();
    };
    check.current = resume;
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
    };
  }, [orgId, router]);
  async function retry(row: IntakeEntry) {
    if (!row.retry) return;
    setBusy(row.id);
    try {
      setNotice(await retryIntake(orgId, row.retry, row.id));
    } catch {
      setNotice("Couldn’t retry. Check the connection.");
    } finally {
      setBusy("");
      check.current();
    }
  }
  const rows = activity.entries;
  return (
    <section className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm" aria-label="Email intake">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Email intake</h2>
        <button type="button" className="font-medium text-brand hover:underline" onClick={() => check.current()}>
          Check now
        </button>
      </div>
      <div role="status" className="text-xs text-slate-600">
        {error || notice || (rows.length ? "Updates automatically" : "Watching for forwarded invoices…")}
      </div>
      <ul className="divide-y divide-slate-100" aria-live="polite">
        {rows.slice(0, more ? rows.length : 3).map((r, i) => (
          <li key={r.id + "-" + i} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0 flex-1 basis-44">
              <p className="truncate font-medium">{r.filename}</p>
              <p className="break-words text-xs text-slate-600">
                {[r.received, r.sender, r.detail].filter(Boolean).join(" · ")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={
                  r.status === "Failed"
                    ? "font-semibold text-red-800"
                    : r.status === "Needs manual entry"
                      ? "font-semibold text-amber-800"
                      : "font-semibold text-brand"
                }
              >
                {r.status}
              </span>
              {r.retry && (
                <button
                  type="button"
                  disabled={!!busy}
                  className="min-h-10 font-semibold text-brand underline"
                  onClick={() => retry(r)}
                >
                  {busy === r.id ? "Retrying…" : "Retry"}
                </button>
              )}
              {r.draft && (
                <button type="button" onClick={() => openDraft(r.draft!)} className="min-h-10 text-brand underline">
                  Open
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {rows.length > 3 && (
        <button type="button" className="py-1 font-medium text-brand" onClick={() => setMore(!more)}>
          {more ? "Show less" : "Recent activity (" + rows.length + ")"}
        </button>
      )}
    </section>
  );
}
