"use client";

import { useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { IconName } from "./icon";
import { GroupLabel } from "./nested-list";
import { useBackLayer } from "./workspace-back";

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
export function Fold({ id, title, count, icon, summary, level = 1, children }: {
  id: string; title: string; count: number; icon: IconName; summary?: string; level?: 1 | 2; children: ReactNode;
}) {
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [openedHere, setOpenedHere] = useState(false);
  const [fallback, setFallback] = useState<boolean>();
  const key = `fold:${id}`;
  const saved = useSyncExternalStore(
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
  const open = fallback ?? saved;
  function toggle() {
    setOpenedHere(!open);
    try {
      if (open) localStorage.setItem(key, "0");
      else localStorage.removeItem(key);
      setFallback(undefined);
      window.dispatchEvent(new Event(CHANGED));
    } catch {
      setFallback(!open);
    }
  }

  useBackLayer(openedHere && open, () => {
    toggle();
    trigger.current?.focus({ preventScroll: true });
    trigger.current?.scrollIntoView({ block: "center" });
  });

  return (
    <section data-fold={id} data-open={open ? "1" : "0"} className={level === 2 ? "st-child" : "st-branch"}>
      <button type="button" ref={trigger} className="st-toggle" onClick={toggle}
        aria-expanded={open} aria-controls={panelId}>
        <GroupLabel icon={icon} title={title} count={count} nested={level === 2} summary={summary}/>
      </button>
      <div className="st-contents" id={panelId} hidden={!open}>{open && children}</div>
    </section>
  );
}
