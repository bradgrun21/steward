"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { askFacilities } from "@/app/actions/assist-search";
import { Icon } from "./icon";
import { buttonClass, inputClass } from "./ui";

type Props = { inventory: boolean; equipment: boolean; photos: boolean };
export function AssistLauncher(props: Props) {
  const path = usePathname();
  return <Launcher key={path} {...props} path={path} />;
}

function Launcher({ path, inventory, equipment, photos }: Props & { path: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof askFacilities>> | null>(null);
  const location = inventory && /^\/locations\/([a-f0-9-]{36})$/i.exec(path)?.[1];
  const asset = (equipment || inventory) && /^\/assets\/[a-f0-9-]{36}$/i.test(path);
  const [local, setLocal] = useState(!!location || asset);
  const sources = [inventory && "approved guides and supplies", equipment && "pilot equipment"].filter(Boolean).join(", plus ");
  const teach = "/inventory?mode=teach" + (location ? "&at=" + location : "");
  const card = "flex w-full items-start gap-3 rounded-xl border border-slate-200 p-4";
  return <div className="no-print">
    <button type="button" className="st-assist-trigger" aria-label="Open Steward Assist" aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}><Icon name="chat" /> Assist</button>
    <dialog ref={dialog} aria-label="Steward Assist" className="st-dialog"
      onClick={e => { if (e.target === dialog.current || (e.target as Element).closest("a")) dialog.current?.close(); }}>
      <div className="space-y-3 p-4">
        <div className="st-dialog-head"><h2>Steward Assist</h2>
          <button aria-label="Close Assist" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </div>
        {inventory && <div className="grid grid-cols-2 gap-2">
          <Link href="/guides" prefetch={false} className="rounded-xl bg-brand p-3 text-white hover:bg-brand-dark">
            <Icon name="list" className="mb-2 size-6" />
            <strong>Guides</strong>
            <p className="text-sm">Teach procedures and troubleshoot.</p>
          </Link>
          <Link href={"/inventory/walk" + (location ? "?at=" + location : "")} prefetch={false}
            className="rounded-xl bg-brand-soft p-3 text-brand-dark hover:bg-emerald-100">
            <Icon name="camera" className="mb-2 size-6" />
            <strong>Supply walk</strong>
            <p className="text-sm">{photos ? "Scan, describe and find supplies." : "Record and find supplies."}</p>
          </Link>
        </div>}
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
          <label htmlFor="assist-query" className="font-semibold">Ask Steward</label>
          <p className="text-sm text-slate-600">Search {sources}.</p>
          <fieldset disabled={busy} className="min-w-0 space-y-2">
            {(location || asset) && <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={local} onChange={e => { setLocal(e.target.checked); setRows(null); }} />
              {asset ? "Only this equipment" : "Only this location"} · Leave search blank to list
            </label>}
            <div className="flex gap-2">
              <input id="assist-query" name="query" maxLength={100} required={!local} onChange={() => setRows(null)}
                className={inputClass + " min-w-0"} placeholder={inventory ? "Projector no signal" : "Equipment name or code"} />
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
        {inventory && <Link href={teach} onClick={e => {
          if (path !== "/inventory") return;
          e.preventDefault();
          window.dispatchEvent(new Event("steward:teach-inventory"));
        }} prefetch={false} className={card + " hover:bg-slate-50"}>
          <Icon name="plus" /><div><strong>Add a supply</strong>
            <p className="text-sm">{photos ? "Draft from a photo or description." : "Enter supplies or use keyboard dictation."} Submit for review.</p>
          </div></Link>}
        <div className="flex gap-4 text-sm font-medium text-brand">
          {inventory && <Link href="/inventory">Inventory</Link>}
          {equipment && <Link href="/assist">Equipment lookup</Link>}
        </div>
      </div>
    </dialog>
  </div>;
}
