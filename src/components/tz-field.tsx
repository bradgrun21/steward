"use client";

import { useEffect, useRef } from "react";

/** Hidden field carrying the browser's time zone, e.g. "America/Phoenix". */
export function TimezoneField() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }, []);
  return <input ref={ref} type="hidden" name="timezone" />;
}
