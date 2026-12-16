"use client";

import { useEffect } from "react";

/** Shown instead of a blank crash page when something on a screen fails. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const updated = /Server Action|was not found on the server/i.test(error.message);
  return (
    <div data-app-error className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
      <h1 className="text-lg font-semibold text-slate-900">{updated ? "Steward was just updated" : "Something went wrong on this screen"}</h1>
      <p className="mt-2 text-sm text-slate-600">
        {updated
          ? "This page was open while an update went out, so it couldn't save. Reload and enter it again."
          : "Nothing else was affected. Try again, or reload the page."}
      </p>
      <div className="mt-4 flex justify-center gap-3">
        {!updated && (
          <button type="button" onClick={reset} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">
            Try again
          </button>
        )}
        <button type="button" onClick={() => window.location.reload()} className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">
          Reload
        </button>
      </div>
      {error.digest && <p className="mt-3 text-xs text-slate-400">Reference: {error.digest}</p>}
    </div>
  );
}
