"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "../icon";
import { buttonClass, secondaryButtonClass } from "../ui";
import { FindingCapture } from "./capture";
import { useFindingQueue } from "./queue";
import { WorkReview, type ReviewProps } from "./review";

type StationProps = ReviewProps & {
  defaultRoom: string; ai: boolean; finished: boolean;
  children: ReactNode;
};

export function WorkStation({defaultRoom, ai, finished, children, ...props}: StationProps) {
  const {walkthroughId, items, rooms} = props;
  const [review, setReview] = useState(finished || !!items.length);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [edited, setEdited] = useState(false);
  const queue = useFindingQueue(walkthroughId);
  const failed = queue.list.filter(r=>r.stage==="failed");
  const saving = queue.list.filter(r=>r.stage==="saving");
  const reading = queue.list.filter(r=>r.stage==="reading");
  const pending = !!(saving.length || reading.length);
  const last = queue.list.find(r=>r.stage==="saved" && items.some(i=>i.draft.id===r.id));
  const warn = busy || dirty || pending || !!failed.length;

  useEffect(()=>{
    if (!warn && !edited) return;
    const protect=(e:BeforeUnloadEvent)=>{e.preventDefault(); e.returnValue=true};
    // App Router links can leave this walk without a browser unload event.
    const checkLink=(e:MouseEvent)=>{
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element && e.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute("download") ||
          (link.pathname===location.pathname && link.search===location.search)) return;
      if (!window.confirm("Leave this walkthrough? Unsent photos, unfinished drafts and unsaved edits may be lost.")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload",protect);
    document.addEventListener("click",checkLink,true);
    return ()=>{
      window.removeEventListener("beforeunload",protect);
      document.removeEventListener("click",checkLink,true);
    };
  },[warn,edited]);

  function show(next:boolean) {
    setReview(next);
    window.scrollTo({top:0});
  }

  return <div className="mx-auto max-w-2xl space-y-4">
    <div className="grid grid-cols-2 gap-2">
      <button className={review?secondaryButtonClass:buttonClass} aria-pressed={!review} disabled={busy}
        onClick={()=>show(false)}><Icon name="camera"/>Capture</button>
      <button className={review?buttonClass:secondaryButtonClass} aria-pressed={review} disabled={busy}
        onClick={()=>show(true)}><Icon name="list"/>Review ({items.length})</button>
    </div>
    {(pending || last && !review || review && dirty) && <div role="status" className="rounded-xl bg-brand-soft px-4 py-3 text-sm text-brand-dark">
      {pending ? [saving.length && saving.length+" uploading", reading.length && reading.length+" saved, drafting now"].filter(Boolean).join(" · ") + ". Keep this page open." :
        review && dirty ? "There is an unsaved issue in Capture." :
        last && <button onClick={()=>show(true)} className="flex w-full items-center gap-2 text-left">
          <Icon name="check"/><span className="flex-1 break-words">{last.hint}</span><span className="font-semibold">Review</span></button>}
    </div>}
    {failed.map(f=><div key={f.id} className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950" role="alert">
      <p className="break-words">Save unconfirmed. {f.hint}</p>
      <div className="flex gap-4">
        <button className={secondaryButtonClass} onClick={()=>f.retry && void queue.send(f.retry)}>Retry upload</button>
        <button onClick={()=>{if(confirm("Discard the unsent copy on this phone?")) queue.dismiss(f.id)}}>Discard copy</button>
      </div>
    </div>)}
    <div hidden={review}>
      <FindingCapture rooms={rooms} defaultRoom={defaultRoom} ai={ai} active={!review} add={queue.add} onDirty={setDirty}/>
      {!!items.length && <button className={secondaryButtonClass+" mt-3 w-full"} onClick={()=>show(true)}>Review findings ({items.length})</button>}
    </div>
    <div hidden={!review}>
      <WorkReview {...props} progress={queue.list} pending={pending} onBusy={setBusy} onEdited={setEdited}/>
    </div>
    {!warn && <div className="space-y-4">
      <a href={"/walkthroughs/"+walkthroughId+"?mode=classic"} className="block py-2 text-center text-sm font-medium text-brand underline">
        Individual actions, vendor orders &amp; holds
      </a>
      {children}
    </div>}
  </div>;
}
