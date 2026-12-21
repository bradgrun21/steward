"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./icon";

/** Disclosure for secondary actions and view choices. All links retain native keyboard behavior. */
export function ActionMenu({ label, children }: { label: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (e: Event) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, []);
  return (
    <details
      ref={ref}
      className="st-menu"
      onKeyDown={(e) => {
        if (e.key === "Escape" && ref.current?.open) {
          ref.current.open = false;
          ref.current.querySelector("summary")?.focus();
        }
      }}
    >
      <summary>
        {label}
        <Icon name="down" className="size-4" />
      </summary>
      <div
        onClick={(e) => {
          if (ref.current && (e.target as Element).closest("a")) ref.current.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}
