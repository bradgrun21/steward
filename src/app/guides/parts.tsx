import Link from "next/link";
import { Icon } from "@/components/icon";
import { guideHref, type GuideDraft, type GuideTarget } from "@/lib/guides";

const symbols = {
  back: "M14 5l-7 7 7 7",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  right: "m9 5 7 7-7 7",
  book: "M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15",
  mic: "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4M9 22h6",
  stop: "M6 6h12v12H6z",
  sound: "M11 4L5 9H2v6h3l6 5z M15 8q4 4 0 8 M18 5q7 7 0 14",
  up: "m6 15 6-6 6 6",
  magic: "M11 4c1 6 2 7 8 8-6 1-7 2-8 8-1-6-2-7-8-8 6-1 7-2 8-8z M19 2v5m-2.5-2.5h5M5 18v4m-2-2h4",
  play: "M7 4v16l12-8z",
  edit: "M4 16L16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1z M14 6l4 4",
};

export function Mark({name}:{name:keyof typeof symbols}) {
  return <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true"
    fill={name === "stop" || name === "play" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round"><path d={symbols[name]}/></svg>;
}

export function Header({back}:{back:string}) {
  return <header><div className="sg-between">
    <Link className="sg-plain" href={back} aria-label="Back"><Mark name="back"/><span>Back</span></Link>
    <Link className="sg-word" href="/guides" aria-label="Steward guides">
      <svg width="26" height="22" viewBox="0 0 34 26" aria-hidden="true"><path fill="#0c5343" d="M1 14 17 2v7L1 21z"/><path fill="#48bc92" d="M17 2 33 14v7L17 9z"/></svg>Steward <span>Guides</span>
    </Link>
    <Link href="/dashboard" aria-label="Close guides" className="sg-icon"><Icon name="close"/></Link>
  </div></header>;
}

export function At({target}:{target:GuideTarget}) {
  return <Link className="sg-at" href={guideHref(target)}>
    <span className="sg-symbol"><Icon name={target.type === "asset" ? "equipment" : "buildings"}/></span>
    <span><strong>{target.name}</strong><small>{target.context}</small></span><Mark name="right"/>
  </Link>;
}
export function Kind({kind}:{kind:GuideDraft["kind"]}) {
  return <span className={"sg-kind " + kind}><Icon name={kind === "procedure" ? "list" : "upkeep"} className="size-4"/>
    {kind === "procedure" ? "Procedure" : "Troubleshooting"}</span>;
}

export function Stop({text}:{text:string}) {
  return <div className="sg-warn"><Icon name="safety"/><div><strong>When to stop</strong>
    <p>{text || "Pause and contact your facilities lead if you’re unsure or the task is outside your training."}</p></div></div>;
}

export function Outline({draft}:{draft:GuideDraft}) {
  return <div className="sg-stack">
    {draft.when && <p><strong>{draft.kind === "procedure" ? "Use when" : "Symptom"}</strong><br/>{draft.when}</p>}
    <Stop text={draft.stop}/>
    <ol className="sg-steps">{draft.steps.map((step, i) =>
      <li key={i}><span className="sg-number">{i + 1}</span><div>{step}</div></li>)}</ol>
    {draft.success && <div className="sg-done"><Icon name="check"/><div><strong>What to look for</strong><p>{draft.success}</p></div></div>}
  </div>;
}
