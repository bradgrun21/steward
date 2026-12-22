"use client";

import Form from "next/form";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icon";
import { buttonClass } from "@/components/ui";

/** The same bottom sheet as More on mobile, a centered dialog on wider screens. */
export function EquipmentSheet({ title, trigger, className, children }: {
  title: string;
  trigger: ReactNode;
  className: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className={className} aria-label={title} aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>
        {trigger}
      </button>
      <dialog ref={dialog} aria-label={title} className="st-dialog no-print"
        onClick={(e) => {
          if (e.target === e.currentTarget || (e.target instanceof Element && e.target.closest("a"))) {
            dialog.current?.close();
          }
        }}
        onClose={() => dialog.current?.querySelector<HTMLFormElement>("[data-equipment-filter-form]")?.reset()}
      >
        <div className="px-5 pb-5">
          <div className="st-dialog-head sticky top-0 z-10 bg-white pt-3">
            <h2>{title}</h2>
            <button type="button" className="st-dismiss" onClick={() => dialog.current?.close()}>
              Close <Icon name="close" className="size-4" />
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}

export function EquipmentSearch({ q, filters, view, children }: {
  q: string;
  view: string;
  filters: Record<string, string>;
  children: ReactNode;
}) {
  const [text, setText] = useState(q);
  const selected = Object.entries(filters).filter(([, value]) => value);
  return (
    <div className="eq-search no-print flex gap-2">
      <Form action="/assets" role="search" data-asset-filters className="st-search min-w-0 flex-1 !gap-1 !pl-0">
        {view && <input type="hidden" name="view" value={view} />}
        {selected.map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <button type="submit" aria-label="Search equipment" className="grid size-11 shrink-0 place-items-center">
          <Icon name="search" className="size-5 text-slate-500" />
        </button>
        <input aria-label="Search" name="q" type="search" enterKeyHint="search" maxLength={100}
          placeholder="Name, model, serial or label" value={text} onChange={(e) => setText(e.target.value)} />
      </Form>
      <EquipmentSheet title="Filter and sort"
        className="flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-brand hover:bg-brand-soft"
        trigger={<>
          <Icon name="settings" />
          <span className="hidden sm:inline">Filters</span>
          {!!selected.length && <span className="rounded-full bg-brand px-1.5 text-xs leading-5 text-white">{selected.length}</span>}
        </>}>
        <Form action="/assets" data-equipment-filter-form className="space-y-4"
          onSubmit={(e) => e.currentTarget.closest("dialog")?.close()}>
          {view && <input type="hidden" name="view" value={view} />}
          <input type="hidden" name="q" value={text} />
          {children}
          <div className="flex items-center gap-5 pt-1">
            <Link href={view ? "/assets?view="+view : "/assets"} className="px-2 py-3 text-sm font-semibold text-brand">Clear all</Link>
            <button type="submit" className={buttonClass + " flex-1"}>Apply filters</button>
          </div>
        </Form>
      </EquipmentSheet>
    </div>
  );
}
