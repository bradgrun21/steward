"use client";

import Link from "next/link";
import { useState } from "react";
import { decideGuide } from "@/app/actions/guides";
import { Icon } from "@/components/icon";
import { useWalkVoice } from "@/components/use-walk-voice";
import { guideHref, type Guide } from "@/lib/guides";
import { At, Kind, Mark, Outline, Stop } from "./parts";

type Decision = Parameters<typeof decideGuide>[1];
type Props = {guide:Guide; previous?:Guide; reviewer:boolean; canReport:boolean};

function Walkthrough({guide, canReport, exit}:{guide:Guide; canReport:boolean; exit:()=>void}) {
  const {draft, target} = guide;
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<"active" | "finished" | "paused">("active");
  const [audio, setAudio] = useState(false);
  const [hint, setHint] = useState("");
  const voice = useWalkVoice(text => command(text));
  const total = draft.steps.length;
  const last = index === total - 1;
  function read(i:number) {
    const caution = draft.stop ? "When to stop. " + draft.stop.replace(/[.!?]+$/, "") + ". " : "";
    voice.speak((i === 0 ? caution : "") + "Step " + (i + 1) + " of " + total + ". " + draft.steps[i]
      + (i === total - 1 && draft.success ? " What to look for. " + draft.success : ""));
  }
  // One tap enables a single command. No voice action can submit a report or mark a task complete.
  function command(text:string) {
    const words = text.trim().toLowerCase().replace(/[.?!]+$/, "");
    if (/^(stop|stop and get help|help|get help)$/.test(words)) return finish("paused");
    if (/^(back|previous|previous step)$/.test(words) && index > 0) return move(index-1);
    if (/^(next|next step|still happening)$/.test(words) && !last) return move(index+1);
    if (/^(repeat|repeat step|read again)$/.test(words) && voice.canSpeak) {
      setHint("");
      return read(index);
    }
    setHint("Try a single command or use the buttons below.");
  }
  function move(i:number) {
    setHint("");
    voice.stop();
    setIndex(i);
    if (audio) read(i);
    window.scrollTo(0,0);
  }
  function finish(next:typeof result) {
    voice.stop();
    setResult(next);
    window.scrollTo(0,0);
  }
  const troubleshooting = draft.kind === "troubleshooting";
  if (result !== "active") return <div className="sg-stack">
    <div className="sg-heading"><span className="sg-label">{target.name} · {draft.title}</span>
      <h1>{result === "paused" ? "Stopped at step " + (index + 1) : troubleshooting ? "Issue resolved" : "Guide complete"}</h1>
    </div>
    {result === "paused" ? <>
      <Stop text={draft.stop}/>
      <p>Share where you stopped with your facilities team.</p>
      {canReport && <>
        <Link className="sg-primary" prefetch={false} href={"/work-orders/new?guide=" + guide.id + "&step=" + (index + 1)}>
          <Icon name="work"/>Draft work order</Link>
        <small>Review the room, equipment and step before sending. No work order has been created.</small>
      </>}
      <button className="sg-secondary" onClick={exit}>Guide overview</button>
    </> : <>
      <div className="sg-done"><Icon name="check"/> {draft.success || "You reached the end of the walkthrough."}</div>
      <Link className="sg-primary" href={guideHref(target)}>Back to guides</Link>
    </>}
  </div>;

  return <div className="sg-stack">
    <div className="sg-between">
      <span className="sg-label">{target.name}</span>
      <button className="sg-plain" onClick={exit}><Mark name="book"/> Overview</button>
    </div>
    <h1>{draft.title}</h1>
    <div className="sg-focus" aria-live="polite">
      <div className="sg-track" aria-hidden="true">{draft.steps.map((_,i) => <i key={i} className={i <= index ? "filled" : ""}/>)}</div>
      <div className="sg-between">
        <strong>Step {index + 1} of {total}</strong>
        {voice.canSpeak && <button className="sg-sound" disabled={voice.listening} aria-pressed={audio} onClick={() => {
          if (audio) voice.stop(); else read(index);
          setAudio(!audio);
        }}><Mark name={audio ? "stop" : "sound"}/>{audio ? "Mute" : "Read aloud"}</button>}
      </div>
      <h2>{draft.steps[index]}</h2>
      {last && draft.success && <p>{draft.success}</p>}
      {voice.supported && <button className="sg-command" aria-pressed={voice.listening}
        onClick={() => {setHint("");voice.listen()}}>
        <Mark name={voice.listening ? "stop" : "mic"}/>
        {voice.listening ? "Listening… Tap to finish" : "Say " +
          [!last && "next", index > 0 && "back", voice.canSpeak && "repeat", "stop"].filter(Boolean).join(" · ")}
      </button>}
    </div>
    {(hint || voice.message) && <small role="status">{hint || voice.message}</small>}
    <Stop text={draft.stop}/>
    <div className="sg-fields">
      {troubleshooting && !last && <button className="sg-secondary" onClick={() => finish("finished")}><Icon name="check"/>That fixed it</button>}
      <div className="sg-pair">
        {index > 0 && <button className="sg-secondary" onClick={() => move(index-1)}><Mark name="back"/>Previous</button>}
        <button className="sg-primary" onClick={() => last ? finish("finished") : move(index+1)}>
          {last ? troubleshooting ? "That fixed it" : "Finish" : troubleshooting ? "Still happening" : "Next step"}
          {last ? <Icon name="check"/> : <Mark name="arrow"/>}
        </button>
      </div>
      <button className="sg-plain sg-red" onClick={() => finish("paused")}><Icon name="flag"/>Stop and get help</button>
    </div>
  </div>;
}

export function Reader({guide, previous, reviewer, canReport}:Props) {
  const [walking, setWalking] = useState(false);
  const [confirm, setConfirm] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const {draft, target} = guide;
  const approved = guide.state === "approved";
  const stale = !!guide.replaces && !approved && previous?.state !== "approved";
  const date = new Date(guide.updatedAt).toLocaleDateString("en-US", {month:"short",day:"numeric",year:"numeric",timeZone:"America/Chicago"});
  async function decide(decision:Decision) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (await decideGuide(guide.id, decision)) {
        setConfirm(null);
        if (decision === "approved") window.scrollTo(0,0);
        else window.location.replace(guideHref(target));
      } else setError("The guide has changed or your access ended. Refresh to see the latest version.");
    } catch { setError("Couldn’t confirm that change. Refresh before trying again."); }
    finally { setBusy(false); }
  }

  if (walking && approved) return <Walkthrough guide={guide} canReport={canReport}
    exit={() => {setWalking(false);window.scrollTo(0,0)}}/>;
  return <div className="sg-stack">
    <At target={target}/>
    <div className="sg-heading">
      <Kind kind={draft.kind}/>
      <h1>{draft.title}</h1>
      {approved ? <small>Approved by {guide.reviewer} · {date}{guide.author !== guide.reviewer && " · Taught by " + guide.author}</small>
        : <small>Submitted by {guide.author} · {date}</small>}
    </div>
    {approved ? <button className="sg-primary" onClick={() => {setWalking(true); window.scrollTo(0,0)}}>
      <Mark name="play"/>Guide me · {draft.steps.length} {draft.steps.length === 1 ? "step" : "steps"}</button> :
      <div className="sg-queue"><Icon name="clock"/><strong>Awaiting approval</strong></div>}
    {previous && <details><summary>Compare with current guide</summary>
      <h2>{previous.draft.title}</h2><Outline draft={previous.draft}/></details>}
    <Outline draft={draft}/>
    {approved && <div className="sg-between">
      <Link className="sg-plain" href={"/guides?guide=" + guide.id + "&teach=1"}><Mark name="edit"/>Suggest an update</Link>
      {reviewer && !confirm && <button className="sg-plain sg-red" onClick={() => setConfirm("archived")}>Archive</button>}
    </div>}
    {reviewer && !approved && !confirm && <>
      {stale ? <div className="sg-error">The earlier version has changed. Reject this update and start from the current guide.</div> :
        <p>Check each step, the room or equipment, and the point where staff should stop.</p>}
      <div className="sg-pair">
        <button className="sg-secondary" onClick={() => setConfirm("rejected")}>Reject</button>
        {!stale && <button className="sg-primary" onClick={() => setConfirm("approved")}><Icon name="check"/>Approve</button>}
      </div>
    </>}
    {reviewer && confirm && <div className="sg-fields">
      <strong>{confirm === "approved" ? guide.replaces ? "Replace the approved guide with this version?" : "Publish this guide to your facilities team?" :
        confirm === "archived" ? "Remove this guide from staff searches and walkthroughs?" : "Reject this submission?"}</strong>
      <div className="sg-pair">
        <button disabled={busy} className="sg-secondary" onClick={() => setConfirm(null)}>Cancel</button>
        <button disabled={busy} className="sg-primary" onClick={() => decide(confirm)}>{busy ? "Saving…" :
          confirm === "approved" ? "Publish guide" : confirm === "archived" ? "Archive guide" : "Reject guide"}</button>
      </div>
    </div>}
    {error && <div className="sg-error" role="alert">{error}</div>}
  </div>;
}
