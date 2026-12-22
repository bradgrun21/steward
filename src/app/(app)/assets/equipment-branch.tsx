"use client";

import { useId, useState, useSyncExternalStore, type ReactNode } from "react";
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
export function EquipmentBranch({ title, kind, count, nested = false, memoryKey, initial, children }: {
  title: string; kind: "type" | "building"; count: number; nested?: boolean;
  memoryKey?: string; initial: boolean; children: ReactNode;
}) {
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

  return <section>
    <button type="button" aria-expanded={open} aria-controls={panelId} onClick={toggle}
      className={"flex w-full items-center gap-3 pr-4 text-left transition-colors focus-visible:-outline-offset-2 " +
        (nested ? "min-h-14 bg-slate-50/60 py-3 pl-6 hover:bg-slate-100 sm:pl-9 " :
          "min-h-17 py-3 pl-4 hover:bg-brand-soft/60 sm:pl-5 ") +
        (open ? "bg-brand-soft/60 text-brand-dark" : "text-slate-900")}>
      <span className={nested ? "grid w-6 shrink-0 place-items-center text-brand" :
        "grid size-10 shrink-0 place-items-center rounded-xl "+(open ? "bg-brand text-white" : "bg-brand-soft text-brand")}>
        <Icon name={icon} className={nested ? "size-[18px]" : "size-[22px]"}/>
      </span>
      <span className={"min-w-0 flex-1 font-semibold tracking-tight wrap-anywhere "+(nested ? "text-sm" : "text-base")}>
        {title}
      </span>
      <span className={"min-w-7 rounded-full px-2 py-0.5 text-center text-sm font-semibold tabular-nums "+
        (nested ? "text-slate-500" : open ? "bg-white text-brand" : "bg-slate-100 text-slate-600")}>{count}</span>
      <Icon name="down" className={"size-4 transition-transform motion-reduce:transition-none "+
        (open ? "text-brand" : "-rotate-90 text-slate-500")}/>
    </button>
    <div id={panelId} hidden={!open} className={"divide-y divide-slate-100 border-t border-slate-100 " +
      (nested ? "ml-9 border-l-2 border-l-emerald-100 sm:ml-12" : "")}>
      {open && children}
    </div>
  </section>;
}
