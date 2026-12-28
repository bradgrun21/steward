"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/icon";

export function ReplyAlert() {
  const path = usePathname();
  const [count, setCount] = useState(0);
  const href = "/organization/operations";
  // Messages already shows the count on its Approvals tab. Don't put a
  // second, independently polled count above the open conversation.
  const reviewing = path === href || path === "/messages/approvals" || path === "/messages" || /^\/messages\/1\d{10}$/.test(path);
  useEffect(() => {
    if (reviewing) return;
    const control = new AbortController();
    async function refresh() {
      if (document.hidden) return;
      try {
        const res = await fetch(href + "/count", { cache: "no-store", signal: control.signal });
        const data = await res.json();
        if (!control.signal.aborted) setCount(Number.isInteger(data.count) ? data.count : 0);
      } catch {
        /* The main queue is independent of this notification. */
      }
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 60000);
    return () => {
      control.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [path, reviewing]);
  if (!count || reviewing) return null;
  return (
    <div role="status" className="no-print bg-emerald-50 text-emerald-950">
      <Link
        href="/messages/approvals"
        prefetch={false}
        className="mx-auto flex max-w-4xl items-center justify-center gap-2 px-4 py-3 text-sm font-semibold"
      >
        <Icon name="chat" className="size-4 shrink-0" />
        {count} work order {count === 1 ? "text needs" : "texts need"} review
        <span aria-hidden>→</span>
      </Link>
    </div>
  );
}
