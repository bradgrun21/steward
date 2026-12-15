"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reloads the screen's data every so often, so new texts show up without a refresh. */
export function AutoRefresh({ seconds = 20 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
