"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEventHandler, type ReactNode } from "react";
import { backTarget, emptyTrail, visit, type Trail } from "@/lib/workspace-history";
import { Icon } from "./icon";

type Layer = () => void;
const Layers = createContext<Set<Layer> | null>(null);
const Memory = createContext<{ trail: Trail; record: (next: Trail) => void } | null>(null);

// The standalone supply scanner and signed-in shell share this root, even
// though they have different headers. Never persist routes in browser storage.
export function WorkspaceHistory({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [trail, record] = useState(emptyTrail);
  const [layers] = useState(() => new Set<Layer>());
  // Public entry points begin a new visit, including a later sign-in as the same user.
  const entry = path === "/login" || path === "/signup" || path === "/forgot" || path.startsWith("/reset/");
  if (entry && trail !== emptyTrail) record(emptyTrail);
  const value = useMemo(() => ({ trail, record }), [trail]);
  return <Layers.Provider value={layers}><Memory.Provider value={value}>{children}</Memory.Provider></Layers.Provider>;
}

// Dismiss the most recently opened inline panel before leaving the screen.
export function useBackLayer(active: boolean, dismiss: Layer) {
  const layers = useContext(Layers);
  const latest = useRef(dismiss);
  useLayoutEffect(() => { latest.current = dismiss; });
  useEffect(() => {
    if (!active || !layers) return;
    const close = () => latest.current();
    layers.add(close);
    return () => { layers.delete(close); };
  }, [active, layers]);
}

export function WorkspaceBack({ scope, className = "st-back", onClick }: {
  scope: string; className?: string; onClick?: MouseEventHandler<HTMLAnchorElement>;
}) {
  const path = usePathname();
  const query = useSearchParams().toString();
  const url = path + (query ? "?" + query : "");
  const { trail, record } = useContext(Memory)!;
  const layers = useContext(Layers);
  const next = useMemo(() => visit(trail, scope, url), [trail, scope, url]);
  useEffect(() => { if (next !== trail) record(next); }, [next, trail, record]);
  if (path === "/dashboard") return null;
  const href = backTarget(next);
  return <Link href={href} replace prefetch={false} className={className} data-workspace-back
    onClick={e => {
      if (e.defaultPrevented || e.button !== 0 || e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
      const dismiss = layers && Array.from(layers).at(-1);
      if (dismiss) {
        e.preventDefault();
        dismiss();
        return;
      }
      onClick?.(e);
    }}>
    <Icon name="down" className="size-4 rotate-90"/>Back
  </Link>;
}
