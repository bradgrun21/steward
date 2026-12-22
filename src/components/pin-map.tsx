import { ZoomBox } from "./zoom-box";
import { pinText } from "@/lib/map-look";
import type { Pin } from "@/lib/maps";

/** Shared look of a pin so the picker, the maps and the lists all match. */
export function pinClass(waiting?: boolean, asset?: boolean, safety?: boolean, storage?: boolean): string {
  if (storage) return "grid min-h-8 min-w-8 place-items-center whitespace-nowrap rounded-lg border-2 border-white bg-brand px-1 text-xs font-bold text-white shadow";
  // equipment is a square so it never reads as work to do, even without colour;
  // shutoffs and safety items are a yellow tag with a letter code
  return `grid h-7 min-w-7 place-items-center whitespace-nowrap border-2 px-1 text-xs font-bold shadow ${safety ? "rounded-sm" : asset ? "rounded-md" : "rounded-full"} ${
    safety ? "border-slate-900 bg-amber-300 text-slate-900" : asset ? "border-white bg-sky-800 text-white" : waiting ? "border-emerald-700 bg-white text-emerald-800" : "border-white bg-red-700 text-white"
  }`;
}

export function PinNumber({ n, waiting, asset, storage, code, label, icon }: { n: number; storage?: boolean; waiting?: boolean; asset?: boolean; code?: string; label?: string | null; icon?: string | null }) {
  return (
    <span className={`${pinClass(waiting, asset, !!code, storage)} shrink-0 print:border-slate-900`} aria-hidden>
      {code ?? pinText(n, label, icon)}
    </span>
  );
}

/** A map picture with numbered pins on it. */
export function PinMap({ src, name, pins }: { src: string; name: string; pins: Pin[] }) {
  return (
    <figure className="break-inside-avoid">
      <ZoomBox>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`Map: ${name}`} className="block h-auto w-full" />
        {pins.map((p) => {
          const style = { left: `${p.x * 100}%`, top: `${p.y * 100}%` };
          const cls = `absolute -translate-x-1/2 -translate-y-1/2 ${pinClass(p.waiting, p.asset, !!p.code, p.storage)}`;
          const text = p.code ?? pinText(p.n, p.label, p.icon);
          const label = `${p.code ?? p.label ?? p.n}: ${p.title}${p.waiting ? " (reported done, waiting for a check)" : ""}`;
          return p.href ? (
            <a key={p.n} href={p.href} style={style} className={`${cls} hover:z-10 hover:scale-110`} title={label} aria-label={label}>
              {text}
            </a>
          ) : (
            <span key={p.n} style={style} className={cls} title={label} role="img" aria-label={label}>
              {text}
            </span>
          );
        })}
      </ZoomBox>
      <figcaption className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-slate-500">
        <span className="font-medium text-slate-700">{name}</span>
        {pins.some((p) => p.waiting) && (
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full bg-red-700" /> To do
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-full border-2 border-emerald-700 bg-white" /> Reported done, to be checked
            </span>
          </span>
        )}
      </figcaption>
    </figure>
  );
}
