"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { querySteward } from "@/app/actions/steward-query";
import type { StewardReply } from "@/lib/steward-query";
import { Icon, type IconName } from "./icon";
import { useWalkVoice } from "./use-walk-voice";

type Access = {
  org: string;
  inventory: boolean;
  equipment: boolean;
  walkthroughs: boolean;
  work: boolean;
  ai: boolean;
};
const AccessContext = createContext<Access | null>(null);

// The layout has already verified the inventory buildings and user. No second
// dashboard-specific lookup and no client-side inference of permissions.
export function StewardTools({ access, children }: { access: Access; children: ReactNode }) {
  return <AccessContext.Provider value={access}>{children}</AccessContext.Provider>;
}

export function FieldShortcuts() {
  const access = useContext(AccessContext);
  if (!access) return null;
  return <div className="st-field-tools no-print">
    {access.work && <Link href="/work-orders/new" className="st-new-work"><Icon name="plus" />New work order</Link>}
    {access.walkthroughs && <Link href="/walkthroughs"><Icon name="camera" />Walkthrough</Link>}
    {access.inventory && <Link href="/inventory/walk"><Icon name="inventory" />Scan supplies</Link>}
  </div>;
}

function Mark() {
  return <span className="ask-mark" aria-hidden="true"><i /><i /><i /></span>;
}

function Answer({ reply, hint }: { reply: StewardReply; hint: string }) {
  if (reply.error) return <p role="alert" className="ask-hint">{reply.error}</p>;
  if (reply.answer) return <div className="ask-answer" data-answer>
    <p>{reply.answer.split(/(#\d+)/g).map((part, i) => {
      const id = part.startsWith("#") && reply.refs?.[part.slice(1)];
      return id ? <Link key={i} href={`/work-orders/${id}`}>{part}</Link> : part;
    })}</p>
    <small>AI summary from your records. Check the linked work orders before acting.</small>
  </div>;
  if (!reply.matches.length) return <p className="ask-hint">No matching records. {hint}</p>;
  return <div className="ask-results">
    <p className="ask-label">{reply.more ? "First 10 results · Refine your search to see more" :
      reply.matches.length === 1 ? "1 result" : reply.matches.length + " results"}</p>
    {reply.matches.map((m, index) => {
      const record = <>
        <span className="ask-item-icon"><Icon name={m.source === "Equipment" ? "equipment" : m.source === "Work order" ? "work" :
          m.source === "Storage location" ? "buildings" : "inventory"} /></span>
        <div><strong>{m.title}</strong><p>{m.detail}</p>
          <small>{m.source}{m.href && <span> · Open record</span>}</small>
        </div>
      </>;
      return m.href ? <Link key={m.href + index} className="ask-result" href={m.href} prefetch={false}>{record}</Link>
        : <div key={index} className="ask-result">{record}</div>;
    })}
  </div>;
}

// Today owns the large entry. Everywhere else uses the compact header entry.
export function AskSteward({ home = false }: { home?: boolean }) {
  const path = usePathname();
  const access = useContext(AccessContext);
  if (!access || (!access.ai && !access.inventory && !access.equipment) || home !== (path === "/dashboard")) return null;
  return <AskPanel key={path} access={access} home={home} path={path} />;
}

function AskPanel({ access, home, path }: { access: Access; home: boolean; path: string }) {
  const { ai, org, inventory, equipment, walkthroughs, work } = access;
  const location = inventory && /^\/locations\/([a-f0-9-]{36})$/i.exec(path)?.[1];
  const asset = equipment && /^\/assets\/[a-f0-9-]{36}$/i.test(path);
  const scoped = Boolean(location || asset);
  const at = location ? "?at=" + location : "";
  const [local, setLocal] = useState(scoped);
  const [query, setQuery] = useState("");
  const [reply, setReply] = useState<StewardReply>();
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const voice = useWalkVoice(edit);
  const from = [inventory && "supplies", equipment && "equipment", work && "order numbers"].filter(Boolean).join(", ");
  const examples: [IconName, string][] = [];
  if (inventory) examples.push(["inventory", "Where are the AA batteries?"]);
  if (ai) examples.push(["work", "Which work orders are still open?"], ["expenses", "What did we spend on HVAC this year?"]);
  else if (equipment) examples.push(["equipment", "Projector"]);
  if (!ai && inventory) examples.push(["search", "Find paper towels"]);

  function edit(value: string) {
    request.current++;
    setBusy(false);
    setQuery(value);
    setReply(undefined);
  }
  function open() {
    if (!dialog.current?.open) dialog.current?.showModal();
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }
  useEffect(() => {
    function onShortcut(e: KeyboardEvent) {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || !(e.target instanceof Element) ||
          e.target.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      open();
    }
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, []);

  async function run(value: string, limited = local) {
    const term = value.trim();
    if (!term && !limited) return;
    voice.stop();
    input.current?.blur();
    setQuery(term);
    setReply(undefined);
    setBusy(true);
    const current = ++request.current;
    try {
      const data = await querySteward(term, limited ? path : "");
      if (request.current === current) setReply(data);
    } catch {
      if (request.current === current) setReply({ matches: [], error: "Steward couldn’t check your records. Please try again." });
    } finally {
      if (request.current === current) setBusy(false);
    }
  }

  return <>
    <button type="button" aria-label="Ask Steward" aria-haspopup="dialog" className={home ? "ask-home no-print" : "ask-top no-print"} onClick={open}>
      <Mark /><strong>Ask Steward</strong>
      {home && <><span className="ask-placeholder">{inventory && ai ? "Find supplies, check work orders or ask a question" :
        ai ? "Ask about work, spending or equipment" : "Search " + from}</span>
        <kbd>/</kbd><Icon name="search" /></>}
    </button>
    <dialog className="st-dialog ask-panel no-print" ref={dialog} aria-label="Ask Steward"
      onClose={() => { voice.stop(); edit(""); setLocal(scoped); }}
      onClick={e => { if (e.target === dialog.current || (e.target as Element).closest("a")) dialog.current?.close(); }}>
      <div className="ask-body" data-ask>
        <div className="ask-head">
          <Mark /><div><h2>Ask Steward</h2><p>{org}</p></div>
          <button aria-label="Close Ask Steward" className="st-dismiss" onClick={() => dialog.current?.close()}>Close <Icon name="close" className="size-4" /></button>
        </div>
        <form onSubmit={e => { e.preventDefault(); if (!busy) void run(query); }}>
          {reply && query ? <button type="button" className="ask-edit" onClick={() => {
            edit(query);
            requestAnimationFrame(() => { input.current?.focus(); input.current?.select(); });
          }}>
            <span>{query}</span><strong>Edit</strong>
          </button> : <div className="ask-input">
            <input id="ask-question" ref={input} aria-label="Question or search" maxLength={ai && !local ? 1000 : 100}
              enterKeyHint="search" autoComplete="off" placeholder={voice.listening ? "Listening…" : local ? "Search here or leave blank" :
                inventory && ai ? "Ask or find an item" : ai ? "Ask about your facilities" : "Search your records"}
              value={query} onChange={e => { voice.stop(); edit(e.target.value); }} />
            {query && <button type="button" aria-label="Clear question" onClick={() => { voice.stop(); edit(""); input.current?.focus(); }}><Icon name="close" /></button>}
            {voice.supported && !query && <button type="button" aria-label={voice.listening ? "Stop dictation" : "Dictate question"}
              aria-pressed={voice.listening} onClick={voice.listen}><Icon name="mic" /></button>}
            <button className="ask-submit" disabled={busy || voice.listening || (!query.trim() && !local)}>{local && !query.trim() ? "List" : "Ask"}</button>
          </div>}
          {(voice.message || voice.listening) && <p className="ask-hint" role="status">{voice.listening ? "Listening… Tap the mic to stop." : voice.message}</p>}
          {scoped && <label className="ask-local"><input type="checkbox" checked={local} onChange={e => {
            voice.stop(); setLocal(e.target.checked); edit("");
          }}/>{asset ? "Only this equipment" : "Only this location"}</label>}
        </form>
        <div className="ask-scroll" aria-live="polite" aria-busy={busy}>
          {busy ? <p className="ask-hint">Checking your records…</p> : reply ? <Answer reply={reply} hint={local
              ? "Try a shorter name or clear the filter to search beyond this page."
              : work ? "Try a name, label or work order number." : "Try a shorter name or check the label."} /> :
            local ? <p className="ask-hint">Select List to see matching records here. Clear the checkbox to search across your workspace.</p> :
            <div className="ask-examples">
              <p className="ask-label">Try asking</p>
              {examples.map(([icon, question]) => <button key={question} onClick={() => void run(question)}>
                <Icon name={icon} />{question}
              </button>)}
            </div>}
          {reply && <button type="button" className="ask-again" onClick={() => { edit(""); requestAnimationFrame(() => input.current?.focus()); }}>Ask another question</button>}
        </div>
        <nav aria-label="Field tools" className="ask-tools">
          {inventory && <><Link href={"/inventory" + at}><Icon name="inventory" />Inventory</Link>
            <Link href={"/inventory/storage" + at}><Icon name="buildings" />Storage</Link></>}
          {equipment && !inventory && <Link href="/assist"><Icon name="equipment" />Equipment</Link>}
          {walkthroughs && <Link href="/walkthroughs"><Icon name="camera" />Walkthroughs</Link>}
        </nav>
      </div>
    </dialog>
  </>;
}
