"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { Building, Item } from "@/lib/inventory";
import type { StoragePlace } from "@/lib/inventory-data";
import { directionsFor, findSupplies, walkSupplies } from "@/lib/walk-find";
import { Icon } from "./icon";
import { useWalkVoice } from "./use-walk-voice";

type Props = { items: Item[]; buildings: Building[]; places: StoragePlace[] };

const chip = "inline-flex min-h-11 max-w-full items-center gap-2 rounded-2xl border border-emerald-900/15 bg-white px-4 py-2 text-left text-sm font-semibold text-brand wrap-anywhere";

export function WalkFind({ items, buildings, places }: Props) {
  const index = useMemo(() => walkSupplies(items, buildings, places), [items, buildings, places]);
  const [query, setQuery] = useState("");
  const [site, setSite] = useState("");
  const matches = useMemo(() => findSupplies(index, query), [index, query]);
  const sites = buildings.filter(b => matches.some(s => s.building.id === b.id));
  const results = site ? matches.filter(s => s.building.id === site) : matches;
  const samples = [...new Set(index.map(s => s.name))].slice(0, 4);
  const voice = useWalkVoice(heard => {
    // When a person answers the clarification, preserve the original item.
    const answer = heard.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
    const building = sites.find(b => b.name.toLowerCase().split(" (")[0] === answer);
    if (!site && sites.length > 1 && building) search(query, building.id);
    else search(heard);
  });

  function search(text: string, buildingId = "") {
    voice.stop();
    setQuery(text);
    setSite(buildingId);
    const rows = findSupplies(index, text).filter(s => !buildingId || s.building.id === buildingId);
    const multipleSites = new Set(rows.map(s => s.building.id)).size > 1;
    voice.speak(!rows.length ? "No approved match. Try a shorter name."
      : rows.length === 1 ? directionsFor(rows[0])
      : multipleSites ? "Which building should I look in?"
      : "I found " + rows.length + " matches. Pick one to hear its location.");
  }

  return <section aria-label="Find supplies" className="mx-auto w-full max-w-[640px] space-y-4 text-emerald-950">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-2xl font-semibold tracking-tight">Find supplies</h2>
      {voice.canSpeak && index.length > 0 && <button type="button" className={chip}
        onClick={voice.toggleMute}>{voice.muted ? "Enable voice" : "Mute replies"}</button>}
    </div>
    {!index.length ? <div className="rounded-2xl border border-emerald-900/10 bg-white p-5">
      <h3 className="font-semibold">No approved supplies yet</h3>
      <p className="mt-2 text-slate-600">Add items on a walk and submit them for review. They’ll appear here once approved in Inventory.</p>
    </div> : <>
      <form className="flex gap-2" role="search" onSubmit={event => { event.preventDefault(); search(query); }}>
        <input aria-label="Supply or location" type="search" placeholder="What do you need?" value={query}
          className="min-h-13 min-w-0 flex-1 rounded-2xl border border-emerald-900/20 bg-white px-4 text-base"
          required maxLength={140} onChange={e => { voice.stop(); setSite(""); setQuery(e.target.value); }} />
        <button className="grid size-13 place-items-center rounded-2xl bg-brand text-white" aria-label="Find supplies">
          <Icon name="search" className="size-6" />
        </button>
      </form>
      {voice.supported ? <button type="button" aria-pressed={voice.listening} onClick={voice.listen}
        className="flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl bg-brand font-semibold text-white">
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4M9 22h6" />
        </svg>{voice.listening ? "Listening… tap to finish" : "Ask out loud"}
      </button> : <p className="text-sm text-slate-600">Type or use your keyboard microphone.</p>}
      {voice.message && <p role="status" className="text-sm">{voice.message}</p>}
      {!query.trim() ? <>
        <p className="text-sm font-medium text-slate-600">Try an approved item</p>
        <div className="flex flex-wrap gap-2">{samples.map(name =>
          <button key={name} type="button" className={chip} onClick={() => search(name)}>{name}</button>)}</div>
      </> : <>
        {sites.length > 1 && <div className="space-y-2">
          <p className="font-semibold">Which building?</p>
          <div className="flex flex-wrap gap-2">{sites.map(b =>
            <button key={b.id} type="button" aria-pressed={site === b.id} className={chip + " aria-pressed:bg-emerald-100"}
              onClick={() => search(query, site === b.id ? "" : b.id)}>{b.name}</button>)}</div>
        </div>}
        <p role="status" className="text-sm text-slate-600">{!results.length ? "No approved match. Try fewer words or a different name."
          : results.length + " approved " + (results.length === 1 ? "match" : "matches")}</p>
        {results.map((s,i) => <article key={s.id + "-" + i} className="space-y-2 rounded-2xl border border-emerald-900/10 bg-white p-4 wrap-anywhere">
          <h3 className="text-lg font-semibold"><Link className="underline underline-offset-4" href={"/inventory?item="+s.id}>{s.name}</Link></h3>
          {s.quantity && <p className="text-sm font-medium">{s.quantity} on hand</p>}
          <p className="text-sm text-slate-600">{s.building.campus} · {s.building.name}</p>
          <p className="rounded-xl bg-emerald-50 p-3 font-semibold text-brand">{s.directions}</p>
          {voice.canSpeak && !voice.muted && <button type="button" className={chip} onClick={() => { voice.stop(); voice.speak(directionsFor(s)); }}>
            <Icon name="chat" /> Read directions
          </button>}
        </article>)}
      </>}
    </>}
  </section>;
}
