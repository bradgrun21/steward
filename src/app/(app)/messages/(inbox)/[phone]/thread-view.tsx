"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icon";
import { useBackLayer } from "@/components/workspace-back";

export function ThreadDetails({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useBackLayer(open, () => setOpen(false));
  return (
    <>
      <div className="col-start-2 row-start-1 flex items-center border-b border-slate-200 pr-2 xl:hidden">
        <button
          type="button"
          aria-controls="thread-details"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="min-h-11 rounded-lg px-2 text-sm font-semibold text-brand hover:bg-brand-soft"
        >
          {open ? "Texts" : "Details"}
        </button>
      </div>
      <aside
        id="thread-details"
        data-side
        aria-label="Conversation details"
        className={`${open ? "block" : "hidden"} min-h-0 min-w-0 space-y-5 overflow-y-auto overscroll-contain bg-white p-4 xl:block xl:border-l xl:border-slate-200`}
      >
        {children}
      </aside>
    </>
  );
}

/** Start at the latest text. Keep the reader's place if they scroll up during a refresh. */
export function MessageHistory({ children, latestId }: { children: ReactNode; latestId?: string }) {
  const pane = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [showLatest, setShowLatest] = useState(false);

  function jump() {
    const view = pane.current;
    if (view) view.scrollTop = view.scrollHeight;
    following.current = true;
    setShowLatest(false);
  }

  useLayoutEffect(() => {
    const view = pane.current!;
    const content = list.current!;
    const align = () => {
      if (following.current) view.scrollTop = view.scrollHeight;
    };
    align();
    // Handles late image/font loads, composing a reply and rotating the phone.
    const resize = new ResizeObserver(align);
    resize.observe(view);
    resize.observe(content);
    return () => resize.disconnect();
  }, [latestId]);

  return (
    <div className="relative min-h-0 flex-1 bg-slate-50">
      <div
        ref={pane}
        data-messages
        // Don't let the browser's scroll anchoring turn a resize into a scroll away from the end.
        style={{ overflowAnchor: showLatest ? "auto" : "none" }}
        role="region"
        aria-label="Message history"
        tabIndex={0}
        className="h-full overflow-y-auto overscroll-contain px-3 py-3 sm:px-4"
        onScroll={(event) => {
          const view = event.currentTarget;
          following.current = view.scrollHeight - view.clientHeight - view.scrollTop < 32;
          setShowLatest(!following.current);
        }}
      >
        <div ref={list}>{children}</div>
      </div>
      {showLatest && (
        <button
          type="button"
          onClick={jump}
          className="absolute bottom-2 left-1/2 flex min-h-10 -translate-x-1/2 items-center gap-1 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-brand shadow-md"
        >
          <Icon name="down" className="size-4" />
          Latest
        </button>
      )}
    </div>
  );
}
