import { middle, svgPoints, type Dot } from "@/lib/areas";

export type Shaded = { id: string; name: string; dots: Dot[]; href?: string; faint?: boolean };

/** A map picture with rooms and areas shaded in and named. */
export function AreaMap({ src, name, areas, children }: { src: string; name: string; areas: Shaded[]; children?: React.ReactNode }) {
  return (
    <figure className="break-inside-avoid">
      <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`Map: ${name}`} className="block h-auto w-full" />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          {areas.map((a) => (
            <polygon
              key={a.id}
              data-area={a.name}
              points={svgPoints(a.dots)}
              vectorEffect="non-scaling-stroke"
              className={a.faint ? "fill-slate-500/15 stroke-slate-500" : "fill-emerald-500/35 stroke-emerald-800"}
              strokeWidth={a.faint ? 1 : 2}
              style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}
            />
          ))}
        </svg>
        {areas.map((a) => {
          const m = middle(a.dots);
          const cls = `absolute max-w-[40%] -translate-x-1/2 -translate-y-1/2 truncate rounded px-1.5 py-0.5 text-[11px] font-semibold leading-tight shadow-sm ${a.faint ? "bg-white/80 text-slate-600" : "bg-white/95 text-emerald-950"}`;
          const style = { left: `${m.x * 100}%`, top: `${m.y * 100}%` };
          return a.href ? (
            <a key={a.id} href={a.href} style={style} className={`${cls} hover:z-10 hover:underline`} title={a.name}>
              {a.name}
            </a>
          ) : (
            <span key={a.id} style={style} className={cls} title={a.name}>
              {a.name}
            </span>
          );
        })}
        {children}
      </div>
      <figcaption className="mt-1 text-xs font-medium text-slate-700">{name}</figcaption>
    </figure>
  );
}
