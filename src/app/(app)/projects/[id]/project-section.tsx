"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import type { IconName } from "@/components/icon";
import { GroupLabel } from "@/components/nested-list";
import { useBackLayer } from "@/components/workspace-back";

export function ProjectSection({ icon, title, summary, count, children, print = true }: {
  icon: IconName; title: string; summary: ReactNode; count?: number; children: ReactNode; print?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useBackLayer(open, () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
    trigger.current?.scrollIntoView({ block: "center" });
  });

  // Keep drafts mounted between toggles. Print the whole record regardless of which panels are open.
  return (
    <section className={print ? "st-branch" : "st-branch no-print"}>
      <button type="button" className="st-toggle no-print" ref={trigger}
        aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
        <GroupLabel icon={icon} title={title} summary={summary} count={count} />
      </button>
      <h2 className="hidden break-after-avoid px-4 pt-4 text-lg font-semibold print:block">
        {title}{count !== undefined && ` (${count})`}
        <span className="ml-3 text-sm font-normal text-slate-600">{summary}</span>
      </h2>
      <div id={id} className={`st-contents px-4 py-3 sm:px-6 sm:py-4 ${open ? "" : "hidden print:block"}`}>
        {children}
      </div>
    </section>
  );
}
