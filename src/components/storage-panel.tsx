"use client";

import Link from "next/link";
import { useState } from "react";
import { storageAction } from "@/app/actions/inventory";
import { inputClass, secondaryButtonClass as button } from "@/components/ui";
import type { StoragePlace } from "@/lib/inventory-data";

export function StoragePanel({ places, locationId, reviewer }: {
  places: (StoragePlace & { contents: string[] })[]; locationId: string; reviewer: boolean;
}) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function send(id: string, action: string, form?: HTMLFormElement) {
    setBusy(true);
    setNotice("");
    try {
      const ok = await storageAction(id, action, form ? String(new FormData(form).get("name")) : "");
      if (ok) form?.reset();
      setNotice(!ok ? "Check for a duplicate or refresh to see the latest changes."
        : form ? "Submitted for review." : "Review complete.");
    } catch { setNotice("Could not confirm changes. Refresh before trying again."); }
    finally { setBusy(false); }
  }
  return <details className="rounded-2xl border border-slate-200 bg-white p-4">
    <summary className="cursor-pointer font-semibold">Storage locations · {places.filter(p => p.approved).length}
      {places.some(p => !p.approved) && " · Review pending"}</summary>
    <fieldset disabled={busy} className="mt-3 min-w-0 space-y-3">
      {places.map(p => <div key={p.id} className="space-y-2 break-words border-t pt-3">
        <strong>{p.label}</strong>
        {p.approved ? <>
          <p className="text-sm">{p.contents.join(", ") || "No approved items yet."}</p>
          <Link href={"/inventory?storage=" + p.id} className="text-sm font-medium text-brand underline">View or add supplies</Link>
        </> : <div className="flex flex-wrap items-center gap-2">
          Pending review
          {reviewer && <>
            <button className={button} onClick={() => send(p.id, "approve")}>Approve</button>
            <button className={button} onClick={() => send(p.id, "reject")}>Reject</button>
          </>}
        </div>}
      </div>)}
      <form className="grid gap-2" onSubmit={e => { e.preventDefault(); void send(locationId, "suggest", e.currentTarget); }}>
        <label>New storage location here<input required name="name" maxLength={90} className={inputClass} placeholder="Cabinet, closet or rack" /></label>
        <button className={button}>Submit for review</button>
      </form>
      <p role="status" className="text-sm">{busy ? "Working…" : notice}</p>
    </fieldset>
  </details>;
}
