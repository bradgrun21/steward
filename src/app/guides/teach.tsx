"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { approvePreview, submitGuide } from "@/app/actions/guides";
import { Icon } from "@/components/icon";
import { useWalkVoice } from "@/components/use-walk-voice";
import { draftFields, guideDraft, guideHref, type Guide, type GuideDraft, type GuideTarget } from "@/lib/guides";
import { At, Kind, Mark, Outline } from "./parts";

const blank: GuideDraft = {kind:"procedure", title:"", when:"", steps:[""], success:"", stop:""};
const cache = z.object({
  time: z.number(), note: z.string().max(5000), draft: draftFields,
  page: z.enum(["capture", "edit", "preview"]),
});
type Page = z.infer<typeof cache>["page"] | "submitted";
type Props = {target: GuideTarget; original?: Guide; cacheKey: string; ai: boolean; reviewer: boolean};

function VoiceStage({active, onClick, hasNote}:{active:boolean; onClick:()=>void; hasNote:boolean}) {
  const wave = [5,9,14,7,19,32,13,9,18,46,29,13,38,60,29,18,40,14,22,8,14,7,5];
  return <button className={"sg-voice" + (active ? " active" : "")} onClick={onClick} aria-pressed={active}>
    <span className="sg-wave" aria-hidden="true">{wave.map((h, i) => <i key={i} style={{height:h, animationDelay:(-i * .09) + "s"}}/>)}</span>
    <span className="sg-mic"><Mark name={active ? "stop" : "mic"}/></span>
    <span className="sg-wave" aria-hidden="true">{wave.map((h, i) => <i key={i} style={{height:h, animationDelay:(-i * .12) + "s"}}/>)}</span>
    <strong>{active ? "Listening… Tap to finish" : hasNote ? "Add another thought" : "Tap to talk"}</strong>
  </button>;
}

function Steps({steps, change}:{steps:string[]; change:(next:string[])=>void}) {
  function move(i:number, delta:number) {
    const next = steps.slice();
    next.splice(i + delta, 0, ...next.splice(i, 1));
    change(next);

  }
  return <div className="sg-fields">
    <h2>Steps</h2>
    {steps.map((text, i) => <div className="sg-step" key={i}>
      <span className="sg-number">{i + 1}</span>
      <textarea id={"step-" + i} rows={Math.min(8, Math.max(2, Math.ceil(text.length / 29)))} aria-label={"Step " + (i + 1)}
        placeholder="One action at a time" value={text} maxLength={400}
        onChange={e => change(steps.map((old,j) => j === i ? e.target.value : old))}/>
      {steps.length > 1 && <div className="sg-tools">
        <button disabled={!i} className="sg-icon" aria-label={"Move step " + (i+1) + " up"} onClick={() => move(i,-1)}><Mark name="up"/></button>
        <button disabled={i === steps.length - 1} className="sg-icon" aria-label={"Move step " + (i+1) + " down"} onClick={() => move(i,1)}><Icon name="down"/></button>
        <button className="sg-plain" onClick={() => change(steps.filter((_,j) => j !== i))}>Remove</button>
      </div>}
    </div>)}
    {steps.length < 15 && <button className="sg-secondary" onClick={() => {
      change([...steps, ""]);
      const active = document.activeElement;
      requestAnimationFrame(() => {
        if (document.activeElement === active || document.activeElement === document.body)
          document.getElementById("step-" + steps.length)?.focus();
      });
    }}><Icon name="plus"/>Add step</button>}
  </div>;
}

function FollowUp({draft, update}:{draft:GuideDraft; update:(fields:Partial<GuideDraft>)=>void}) {
  const [error,setError] = useState("");
  const field = !draft.title.trim() ? "title" : !draft.when.trim() ? "when" : !draft.stop.trim() ? "stop" : null;
  const voice = useWalkVoice(text => {
    if (!field) return;
    if (text.length <= ({title:100, when:240, stop:300})[field]) {
      update({[field]:text});
      setError("");
    } else setError("Try a shorter answer, or type it below.");
  });
  if (!field) return null;
  const prompt = field === "title" ? "What should we call this guide?" : field === "when" ?
    "What tells you something is wrong?" : "When should staff stop and who should they call?";
  return <div className="sg-follow">
    <strong>{prompt}</strong>
    <div className="sg-between">
      {voice.canSpeak && <button className="sg-icon" aria-label="Read question aloud" onClick={() => voice.speak(prompt)}><Mark name="sound"/></button>}
      {voice.supported && <button className="sg-plain" onClick={voice.listen}><Mark name={voice.listening ? "stop" : "mic"}/>{voice.listening ? "Listening…" : "Reply"}</button>}
      <button className="sg-plain" onClick={() => {voice.stop();document.getElementById(field)?.focus()}}>Type answer<Mark name="edit"/></button>
    </div>
    {(error || voice.message) && <small role="status">{error || voice.message}</small>}
  </div>;
}

export function Teach({target, original, cacheKey, ai, reviewer}: Props) {
  const initial = original ? "edit" : "capture";
  const [page, setPage] = useState<Page>(initial);
  const [draft, setDraft] = useState<GuideDraft>(original?.draft ?? blank);
  const [note, setNote] = useState("");
  const [ready, setReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveable, setSaveable] = useState(true);
  const [published, setPublished] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const request = useRef<AbortController | null>(null);
  const voice = useWalkVoice(text => {
    const next = [note.trim(), text].filter(Boolean).join("\n");
    if (next.length > 5000) return setError("That would exceed 5,000 characters. Shorten your notes and repeat the last part.");
    setNote(next);
    setError("");
  });
  const trouble = draft.kind === "troubleshooting";
  const home = guideHref(target);
  const locked = busy || voice.listening;
  const dirty = note || JSON.stringify(draft) !== JSON.stringify(original?.draft ?? blank);

  useEffect(() => {
    let alive = true;
    queueMicrotask(() => {
      if (!alive) return;
      try {
        const saved = cache.safeParse(JSON.parse(sessionStorage.getItem(cacheKey) || "null"));
        if (saved.success && Date.now() - saved.data.time < 8 * 3600000) {
          const { draft, note, page } = saved.data;
          setDraft(draft);
          setNote(note);
          setPage(page === "preview" && !guideDraft.safeParse(draft).success ? "edit" : page);
          setRestored(true);
        } else sessionStorage.removeItem(cacheKey);
      } catch { setSaveable(false); }
      setReady(true);
    });
    return () => { alive = false; request.current?.abort() };
  }, [cacheKey]);

  useEffect(() => {
    if (!ready || !saveable) return;
    try {
      if (!dirty || page === "submitted") sessionStorage.removeItem(cacheKey);
      else sessionStorage.setItem(cacheKey, JSON.stringify({ draft, note, page, time:Date.now() }));
    } catch { queueMicrotask(() => setSaveable(false)); }
  }, [ready, saveable, cacheKey, dirty, draft, note, page]);

  function go(next:Page) {
    voice.stop();
    setError("");
    setRestored(false);
    setConfirmReset(false);
    setPage(next);
    window.scrollTo(0, 0);
  }
  function update(fields:Partial<GuideDraft>) {
    setDraft({...draft, ...fields});
    setError("");
  }
  function manual() {
    const lines = note.split(/\n+|(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
    if (lines.length && lines.length <= 15 && lines.every(s => s.length <= 400)) update({steps:lines});
    go("edit");
  }

  async function organize() {
    if (!note.trim() || locked || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const timer = setTimeout(() => controller.abort(), 18000);
    setBusy(true);
    setError("");
    try {
      const data = new FormData();
      data.set("description", note);
      data.set("kind", draft.kind);
      data.set("targetType", target.type);
      data.set("targetId", target.id);
      const response = await fetch("/api/guides/draft", {
        method:"POST", body:data, headers:{"x-steward-draft":"1"}, signal:controller.signal,
      });
      const body = await response.json().catch(() => null);
      const result = draftFields.safeParse(body?.draft);
      if (!response.ok || !result.success || result.data.kind !== draft.kind || !result.data.steps.length) {
        return setError(body?.error || "I couldn’t organize that. Your words are here to edit by hand.");
      }
      setDraft(result.data);
      go("edit");
    } catch {
      setError("Steward couldn’t finish organizing. Your notes are still here. Try again or enter steps yourself.");
    } finally {
      clearTimeout(timer);
      request.current = null;
      setBusy(false);
    }
  }

  function preview() {
    const result = guideDraft.safeParse(draft);
    if (!result.success) {
      const issue = result.error.issues[0];
      setError(issue.message);
      const field = issue.path[0] === "steps" ? "step-" + draft.steps.findIndex(s => !s.trim()) : String(issue.path[0]);
      document.getElementById(field)?.focus();
      return;
    }
    setDraft(result.data);
    go("preview");
  }
  async function submit(publish:boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const ref = {type: target.type, id: target.id};
      const ok = publish ? await approvePreview(ref, draft, original?.id ?? null) : await submitGuide(ref, draft, original?.id ?? null);
      if (!ok) return setError("Check for an identical guide or a changed record. Your draft is still here.");
      setPublished(typeof ok === "string" ? ok : "");
      go("submitted");
    } catch { setError("Couldn’t confirm submission. Check the review list before retrying."); }
    finally { setBusy(false); }
  }

  if (!ready) return <p role="status">Opening Teach Steward…</p>;
  if (page === "submitted") return <div className="sg-stack">
    <div className="sg-heading">
      <span className="sg-label"><Icon name="check"/>{published ? "Guide published" : "Sent for review"}</span>
      <h1>{draft.title}</h1>
      <p>{published ? "Your team can now find this guide in Assist and follow it step by step." : original ? "The existing guide stays available until this update is approved." : "After approval, your team can find this guide in Assist and on the record below."}</p>
    </div>
    <At target={target}/>
    {published ? <Link className="sg-primary" href={"/guides?guide=" + published}>Open guide<Mark name="arrow"/></Link> :
      <Link href={home + "&review=1"} className="sg-primary">{reviewer ? "Review now" : "My submissions"}<Mark name="arrow"/></Link>}
    {!original && <button className="sg-secondary" onClick={() => {setDraft(blank);setNote("");go("capture")}}>Teach another here</button>}
  </div>;

  return <div className="sg-stack">
    <div className="sg-between">
      <h1>{page === "capture" ? "Teach Steward" : page === "edit" ? original ? "Update guide" : "Shape your guide" : "Preview"}</h1>
      <span className="sg-progress" aria-label={"Step " + (page === "capture" ? 1 : page === "edit" ? 2 : 3) + " of 3"}>
        <i/><i className={page === "capture" ? "empty" : ""}/><i className={page !== "preview" ? "empty" : ""}/>
      </span>
    </div>
    <At target={target}/>
    {restored && <div role="status" className="sg-done"><Icon name="check"/>Draft restored from this tab.</div>}
    {page === "capture" && <>
      <div className="sg-tabs">{(["procedure", "troubleshooting"] as const).map(kind =>
        <button key={kind} disabled={locked} aria-pressed={kind === draft.kind} onClick={() => update({kind})}>
          <Icon name={kind === "procedure" ? "list" : "upkeep"}/>{kind === "procedure" ? "Procedure" : "Troubleshooting"}
        </button>)}</div>
      <div className="sg-fields">
        <h2>{trouble ? "What goes wrong here?" : "How do you do it?"}</h2>
        <p>{trouble ? "Describe the symptom, what to check and when to call for help." : "Say when to start, walk through each step and describe what done looks like."}</p>
        {voice.supported && !busy && <VoiceStage active={voice.listening} onClick={voice.listen} hasNote={!!note.trim()}/>}
        {voice.message && <small role="status">{voice.message}</small>}
        <textarea aria-label="Your instructions" rows={note ? 5 : 3} maxLength={5000} disabled={locked} value={note}
          onChange={e => {setNote(e.target.value);setError("")}}
          placeholder={trouble ? "No sound. When the mic is silent, check the mute light. If it stays silent, stop and call the AV team." : "Sunday setup. Before service, set out six chairs. Place a sign by the door."}/>
        <small>{voice.supported ? "Speak or type." : "Type or use keyboard dictation."} One sentence per step.</small>
      </div>
      {ai && <small>Organizing sends the text to Anthropic. Leave out access codes and personal details.</small>}
      {error && <div role="alert" className="sg-error">{error}</div>}
      <div className="sg-fields">
        {ai && <button className="sg-primary" disabled={!note.trim() || locked} aria-busy={busy} onClick={organize}>
          <Mark name="magic"/>{busy ? "Organizing your words…" : "Organize with AI"}</button>}
        <button className={ai ? "sg-plain" : "sg-primary"} disabled={locked} onClick={manual}>
          <Mark name="edit"/>{note.trim() ? "Edit steps myself" : "Enter steps myself"}</button>
      </div>
    </>}
    {page === "edit" && <>
      <Kind kind={draft.kind}/>
      {note && trouble && <FollowUp draft={draft} update={update}/>}
      {note && <details><summary>Check original notes</summary><p className="sg-note">{note}</p></details>}
      <div className="sg-fields">
        <label>Guide title<input id="title" value={draft.title} maxLength={100} placeholder={trouble ? "No sound from microphone" : "Sunday room setup"} onChange={e => update({title:e.target.value})}/></label>
        <label>{trouble ? "What will staff notice?" : "When to use this (optional)"}
          <textarea id="when" rows={2} value={draft.when} maxLength={240} onChange={e => update({when:e.target.value})}/></label>
      </div>
      <Steps steps={draft.steps} change={steps => update({steps})}/>
      <div className="sg-fields">
        <label>How will they know it worked? (optional)<textarea id="success" rows={2} value={draft.success} maxLength={240} onChange={e => update({success:e.target.value})}/></label>
        <label>When to stop and who to contact{!trouble && " (optional)"}<textarea id="stop" rows={2} value={draft.stop}
          maxLength={300} onChange={e => update({stop:e.target.value})} placeholder="If the issue continues, stop and contact…"/></label>
      </div>
      {!original && <details><summary>Go back to dictation</summary>
        <p>This keeps your original notes and clears edits to the steps.</p>
        <button className="sg-plain" onClick={() => {setDraft({...blank,kind:draft.kind});go("capture")}}>Return to notes</button>
      </details>}
      <div className="sg-bar">{error && <div className="sg-error" role="alert">{error}</div>}
        <button className="sg-primary" onClick={preview}>Preview guide<Mark name="arrow"/></button>
      </div>
    </>}
    {page === "preview" && <>
      <div className="sg-heading"><Kind kind={draft.kind}/><h2>{draft.title}</h2></div>
      <Outline draft={draft}/>
      <p>Check the order and any warnings. {reviewer ? original ? "Publishing replaces the previous version." : "Publishing makes this guide available to your team." : "A reviewer must approve this guide before your team can use it."}</p>
      {error && <div className="sg-error" role="alert">{error}</div>}
      <div className="sg-pair">
        <button className="sg-secondary" disabled={busy} onClick={() => go("edit")}>Edit</button>
        <button className="sg-primary" disabled={busy} onClick={() => submit(reviewer)}>{busy ? "Saving…" : reviewer ? "Approve and publish" : "Send for review"}</button>
      </div>
      {reviewer && <button className="sg-plain" disabled={busy} onClick={() => submit(false)}>Send for review</button>}
    </>}
    {dirty && !locked && (note || page !== "capture") && <div className="sg-between">
      <small>{saveable ? "Draft saved in this tab for 8 hours." : "Keep this tab open to avoid losing edits."}</small>
      {confirmReset ? <><button className="sg-plain" onClick={() => setConfirmReset(false)}>Keep</button>
        <button className="sg-plain sg-red" onClick={() => {setDraft(original?.draft ?? blank);setNote("");go(initial)}}>Discard edits</button></> :
        <button className="sg-plain" onClick={() => setConfirmReset(true)}>Reset</button>}
    </div>}
  </div>;
}
