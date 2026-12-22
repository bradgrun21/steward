"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { askFacilities } from "@/app/actions/assist-search";
import { Icon, type IconName } from "./icon";
import { buttonClass, inputClass } from "./ui";

type Props = { inventory: boolean; equipment: boolean; walkthroughs: boolean };
export function AssistLauncher(props: Props) {
  const path = usePathname();
  return <Launcher key={path} {...props} path={path} />;
}

function Launcher({ path, inventory, equipment, walkthroughs }: Props & { path: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof askFacilities>> | null>(null);
  const location = inventory && /^\/locations\/([a-f0-9-]{36})$/i.exec(path)?.[1];
  const asset = equipment && /^\/assets\/[a-f0-9-]{36}$/i.test(path);
  const [local, setLocal] = useState(!!location || asset);
  const sources = [inventory && "approved supplies and storage locations", equipment && "equipment"].filter(Boolean).join(", plus ");
  const at = location ? "?at=" + location : "";
  const actions: { title: string; hint: string; icon: IconName; href: string }[] = [];
  if (inventory) {
    actions.push(
      { title: "Storage locations", hint: "Set up closets, cabinets and racks.", icon: "buildings", href: "/inventory/storage" + at },
      { title: "Inventory", hint: "Find supplies or scan a shelf.", icon: "equipment", href: "/inventory" + at },
    );
  } else if (equipment) {
    actions.push({ title: "Equipment lookup", hint: "Find equipment by name or code.", icon: "search", href: "/assist" });
  }
  if (walkthroughs) {
    actions.push({ title: "Walkthroughs", hint: "Capture issues and create work orders.", icon: "work", href: "/walkthroughs" });
  }
  return <div className="no-print">
    <button type="button" className="st-assist-trigger" aria-label="Open Steward Assist" aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}>Assist</button>
    <dialog ref={dialog} aria-label="Steward Assist" className="st-dialog"
      onClick={e => { if (e.target === dialog.current || (e.target as Element).closest("a")) dialog.current?.close(); }}>
      <div className="space-y-3 p-4">
        <div className="st-dialog-head"><h2>Steward Assist</h2>
          <button aria-label="Close Assist" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </div>
        <nav aria-label="Facilities" className="divide-y divide-slate-200 rounded-2xl border border-slate-200">
          {actions.map(({ title, hint, icon, href }) => (
            <Link key={title} href={href} prefetch={false} aria-label={title}
              className="flex items-center gap-3 p-3 first:rounded-t-2xl last:rounded-b-2xl hover:bg-slate-50">
              <span className="shrink-0 rounded-xl bg-brand-soft p-2.5 text-brand-dark"><Icon name={icon} /></span>
              <span className="min-w-0 flex-1">
                <strong className="block">{title}</strong>
                <span className="block text-sm text-slate-600">{hint}</span>
              </span>
              <Icon name="down" className="size-4 -rotate-90 text-brand" />
            </Link>
          ))}
        </nav>
        <form className="space-y-3 rounded-xl bg-slate-50 p-4" onSubmit={async e => {
          e.preventDefault();
          const query = String(new FormData(e.currentTarget).get("query") || "");
          setBusy(true);
          setRows(null);
          setError(false);
          try { setRows(await askFacilities(query, local ? path : "")); }
          catch { setError(true); }
          finally { setBusy(false); }
        }}>
          <label htmlFor="assist-query" className="font-semibold">Search records</label>
          <p className="text-sm text-slate-600">Find {sources}.</p>
          <fieldset disabled={busy} className="min-w-0 space-y-2">
            {(location || asset) && <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={local} onChange={e => { setLocal(e.target.checked); setRows(null); }} />
              {asset ? "Only this equipment" : "Only this location"} · Leave search blank to list
            </label>}
            <div className="flex gap-2">
              <input id="assist-query" name="query" maxLength={100} required={!local} onChange={() => setRows(null)}
                className={inputClass + " min-w-0"} placeholder={inventory ? "Where are the AA batteries?" : "Equipment name or code"} />
              <button className={buttonClass}>Find</button>
            </div>
          </fieldset>
          <div role="status" className="text-sm">{busy ? "Searching…" : error ? "Search unavailable. Try again." :
            rows && (!rows.length ? "No matching records. Try fewer words or broaden the search." :
              rows.length > 10 ? "First 10 results. Narrow your search for more." : rows.length + " found")}</div>
          {rows?.slice(0, 10).map((r, i) => {
            const content = <div className="min-w-0 flex-1 break-words">
              <small className="text-brand">{r.source}</small><p className="font-semibold">{r.title}</p>
              <p className="text-sm">{r.detail}</p>
            </div>;
            return r.href ? <Link key={r.href} href={r.href} prefetch={false}
              className="flex items-center gap-2 border-t pt-2 hover:text-brand">
              {content}<Icon name="down" className="size-4 -rotate-90 text-brand" />
            </Link> : <div key={i} className="border-t pt-2">{content}</div>;
          })}
        </form>
      </div>
    </dialog>
  </div>;
}
