"use client";

import { useBackLayer } from "@/components/workspace-back";
import { useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { categoryIcon } from "@/components/asset-row";
import { Icon } from "@/components/icon";

export function GroupOrder({ buildingFirst, byType, byBuilding }: {
  buildingFirst: boolean; byType: string; byBuilding: string;
}) {
  const router = useRouter();
  return <label className="relative flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-brand focus-within:ring-2">
    {buildingFirst ? "By building" : "By type"}
    <Icon name="down" className="size-4" />
    <select aria-label="Group equipment by" className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      value={buildingFirst ? "building" : "type"}
      onChange={e => router.replace(e.target.value === "building" ? byBuilding : byType, { scroll: false })}>
      <option value="type">By type</option>
      <option value="building">By building</option>
    </select>
  </label>;
}

const subscribe = () => () => {};

// Remember the unfiltered tree in this tab only. A search opens its own
// branches without changing the user's place when they clear the search.
export function EquipmentBranch({ title, kind, count, summary, nested = false, memoryKey, initial, children }: {
  title: string; kind: "type" | "building"; count: number; summary?: string; nested?: boolean;
  memoryKey?: string; initial: boolean; children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const [chosen, setChosen] = useState<boolean>();
  const saved = useSyncExternalStore(subscribe, () => {
    if (!memoryKey) return initial;
    try {
      const value = sessionStorage.getItem(memoryKey);
      return value === null ? initial : value === "1";
    } catch { return initial; }
  }, () => initial);
  const open = chosen ?? saved;
  const icon = kind === "type" ? categoryIcon(title) : "buildings";

  function toggle() {
    setChosen(!open);
    if (memoryKey) {
      try { sessionStorage.setItem(memoryKey, open ? "0" : "1"); }
      catch { /* The button still works in private browsing. */ }
    }
  }

  // Only step out of branches explicitly opened on this visit. A saved
  // expansion or search result must never trap the user on this page.
  useBackLayer(chosen === true, () => {
    toggle();
    trigger.current?.focus({ preventScroll: true });
    trigger.current?.scrollIntoView({ block: "center" });
  });

  return <section className={nested ? "eq-child" : "eq-branch"}>
    <button ref={trigger} type="button" aria-expanded={open} aria-controls={panelId} onClick={toggle}
      className="eq-toggle" data-icon={icon}>
      <span className="eq-symbol">
        <Icon name={icon} className={nested ? "size-[18px]" : "size-[22px]"} />
      </span>
      <span className="eq-name">
        {title}
        {summary && <small aria-hidden="true">{summary}</small>}
      </span>
      <span className="eq-count">{count}</span>
      <Icon name="down" className="size-4" />
    </button>
    <div id={panelId} hidden={!open} className="eq-contents">
      {open && children}
    </div>
  </section>;
}
