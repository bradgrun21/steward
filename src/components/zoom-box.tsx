"use client";

import { useState } from "react";

const STEPS = [0.5, 0.75, 1, 1.5, 2, 3, 4];

/** Wraps a map picture with zoom buttons. Zoomed in, the map scrolls inside its frame; zoomed out, it shrinks to fit a short screen. */
export function ZoomBox({ children, frame = "rounded-lg border border-slate-200 bg-slate-100" }: { children: React.ReactNode; frame?: string }) {
  const [i, setI] = useState(2);
  const z = STEPS[i];
  const btn = "grid h-8 min-w-8 place-items-center rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40";
  return (
    <div data-zoom={z}>
      <div className="no-print mb-1 flex items-center justify-end gap-1">
        <button type="button" className={btn} aria-label="Zoom out" disabled={i === 0} onClick={() => setI(i - 1)}>−</button>
        <span className="min-w-12 text-center text-xs tabular-nums text-slate-600" aria-live="polite">{Math.round(z * 100)}%</span>
        <button type="button" className={btn} aria-label="Zoom in" disabled={i === STEPS.length - 1} onClick={() => setI(i + 1)}>+</button>
        <button type="button" className={btn} disabled={z === 1} onClick={() => setI(2)}>Fit</button>
      </div>
      <div className={`${frame} ${z > 1 ? "max-h-[80vh] overflow-auto overscroll-contain" : "overflow-hidden"} print:!max-h-none print:!overflow-hidden`}>
        <div className="relative mx-auto print:!w-full" style={{ width: `${z * 100}%` }}>
          {children}
        </div>
      </div>
    </div>
  );
}
