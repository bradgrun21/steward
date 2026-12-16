"use client";

import { useSyncExternalStore, type ReactNode } from "react";

const CHANGED = "fold-changed";
function subscribe(run: () => void) {
  window.addEventListener(CHANGED, run);
  window.addEventListener("storage", run);
  return () => {
    window.removeEventListener(CHANGED, run);
    window.removeEventListener("storage", run);
  };
}

/**
 * A heading that folds what's under it away. Which ones are folded is
 * remembered on this device, so the list opens the way it was left.
 */
export function Fold({ id, title, count, level = 1, children }: { id: string; title: string; count: number; level?: 1 | 2; children: ReactNode }) {
  const key = `fold:${id}`;
  const open = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(key) !== "0";
      } catch {
        return true;
      }
    },
    () => true,
  );
  function toggle() {
    try {
      if (open) localStorage.setItem(key, "0");
      else localStorage.removeItem(key);
    } catch {}
    window.dispatchEvent(new Event(CHANGED));
  }
  return (
    <section data-fold={id} data-open={open ? "1" : "0"}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className={`mb-2 flex w-full items-center gap-2 text-left ${level === 1 ? "text-sm font-semibold uppercase tracking-wide text-slate-500" : "text-sm font-semibold text-slate-700"} hover:text-slate-900`}
      >
        <span aria-hidden className={`inline-block w-3 text-xs transition-transform ${open ? "rotate-90" : ""}`}>▶</span>
        <span>
          {title} <span className="font-normal normal-case text-slate-500">· {count}</span>
        </span>
      </button>
      {open && children}
    </section>
  );
}
