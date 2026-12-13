"use client";

import { useEffect, useRef, useState } from "react";

export type ChartBar = {
  key: string;
  month: string; // "Jan"
  year: string; // "2026"
  value: number;
  valueLabel: string; // "12,400 kWh"
  detail: string; // "Bill ending Mar 14, 2026 · $1,204.11"
  flag: string | null;
};

const H = 220;
const PAD = { top: 22, right: 8, bottom: 38, left: 46 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}

function compact(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${+(n / 1000).toFixed(1)}k`;
  return String(+n.toFixed(1));
}

/** One series of bars, one per bill. Hover or tap a bar for the details. */
export function UsageChart({ bars, label, prefix = "" }: { bars: ChartBar[]; label: string; prefix?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(280, el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const max = niceMax(Math.max(...bars.map((b) => b.value)));
  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = plotW / bars.length;
  const barW = Math.max(4, Math.min(22, step - 4));
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  // show as many month labels as fit
  const every = Math.ceil(30 / step);
  const active = hover !== null ? bars[hover] : null;

  return (
    <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
      <svg width={width} height={H} role="img" aria-label={`${label} for each bill. The same numbers are in the table below.`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#94a3b8" : "#e2e8f0"} strokeWidth={1} />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="#64748b">
              {prefix}
              {compact(t)}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const cx = PAD.left + step * i + step / 2;
          const top = y(b.value);
          const h = Math.max(PAD.top + plotH - top, b.value > 0 ? 2 : 0);
          const r = Math.min(4, barW / 2, h);
          const x0 = cx - barW / 2;
          const base = PAD.top + plotH;
          const showMonth = i % every === 0;
          return (
            <g key={b.key}>
              {hover === i && <rect x={cx - step / 2} y={PAD.top - 6} width={step} height={plotH + 6} fill="#f1f5f9" />}
              {h > 0 && (
                <path
                  d={`M${x0},${base} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + barW - r} Q${x0 + barW},${top} ${x0 + barW},${top + r} V${base} Z`}
                  fill={b.flag ? "#b45309" : "#0f5c4c"}
                />
              )}
              {b.flag && (
                <text x={cx} y={top - 6} textAnchor="middle" fontSize={12} fontWeight={700} fill="#92400e">
                  !
                </text>
              )}
              {showMonth && (
                <text x={cx} y={base + 15} textAnchor="middle" fontSize={11} fill="#64748b">
                  {b.month}
                </text>
              )}
              {(i === 0 || b.month === "Jan") && (
                <text x={cx} y={base + 30} textAnchor="middle" fontSize={11} fontWeight={600} fill="#475569">
                  {b.year}
                </text>
              )}
              <rect
                x={cx - step / 2}
                y={PAD.top - 6}
                width={step}
                height={plotH + 6 + PAD.bottom}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onClick={() => setHover(i)}
              />
            </g>
          );
        })}
      </svg>
      {active && hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-0 z-10 w-56 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg"
          style={{
            // beside the bar, on whichever side has room, so the bar itself stays visible
            left:
              PAD.left + step * (hover + 1) + 6 + 224 <= width
                ? PAD.left + step * (hover + 1) + 6
                : Math.max(PAD.left + step * hover - 6 - 224, 0),
          }}
        >
          <p className="text-sm font-bold text-slate-900">{active.valueLabel}</p>
          <p className="text-slate-600">{active.detail}</p>
          {active.flag && <p className="mt-1 font-semibold text-amber-800">! {active.flag}</p>}
        </div>
      )}
    </div>
  );
}
