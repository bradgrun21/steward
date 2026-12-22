"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useWalkCamera } from "@/components/use-walk-camera";
import { useWalkVoice } from "@/components/use-walk-voice";
import { WalkFind } from "@/components/walk-find";
import { submitWalk } from "@/app/actions/walk-submit";
import { categories, type Building, type Item } from "@/lib/inventory";
import type { StoragePlace } from "@/lib/inventory-data";
import { correctedCount, combineDraft, emptySpot, findBuilding, freshItem, ready, sameItem, submission, walkCache, walkFields,
  type Observation, type Spot } from "@/lib/supply-walk";
import { Glyph, Shelf, WalkEditor } from "./parts";

type Props = {initial:Spot; cacheKey:string; orgName:string; buildings:Building[]; places:StoragePlace[]; items:Item[]; ai:boolean};
type View = "walk" | "review" | "find";
const nameOf=(b?:Building)=>b?.name.split(" (")[0]||"";
const summary=(r:Observation)=>[r.name,r.observed].filter(Boolean).join(". ");
function PhotoPreview({ file, name }: { file: File; name: string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={image} className="size-20 rounded-xl object-cover" alt={"Photo of " + name} />;
}
function question(r:Observation) {
  if(!r.buildingId)return "Which building?";
  if(!r.spot.trim())return "Where do you keep it?";
  if(!r.category)return "Which category fits?";
  return "Does that look right?";
}
function stripSpace(s:string){return s.trim().replace(/\s+/g," ")}
function Location({spot,buildings,places}:{spot:Spot;buildings:Building[];places:StoragePlace[]}){
  const where=places.find(p=>p.id===spot.storageId);
  const b=buildings.find(b=>b.id===spot.buildingId);
  return <>{[nameOf(b),where?.label,where?.name===spot.spot?"":spot.spot].filter(Boolean).join(" · ")||"Set location"}</>;
}

export default function SupplyWalk({initial,cacheKey,orgName,buildings,places,items,ai}:Props){
  const camera=useWalkCamera();
  const [view,setView]=useState<View>("walk");
  const [location,setLocation]=useState<Spot>(initial);
  const [rows,setRows]=useState<Observation[]>([]);
  const [current,setCurrent]=useState<Observation|null>(null);
  const [editor,setEditor]=useState<{row:Observation;locationOnly:boolean}|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [photo,setPhoto]=useState<File|null>(null);
  const [savePhoto,setSavePhoto]=useState(false);
  const [attachments,setAttachments]=useState<Record<string, File>>({});
  const attachmentBytes=Object.values(attachments).reduce((total,file)=>total+file.size,0);
  const tooLarge=attachmentBytes>18_000_000;
  const pendingPhotos=attachmentBytes>0 || !!(photo && savePhoto);
  const [preview,setPreview]=useState("");
  const [note,setNote]=useState("");
  const [heard,setHeard]=useState("");
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [work,setWork]=useState("");
  const [sent,setSent]=useState(0);
  const [cached,setCached]=useState(true);
  const [textMode,setTextMode]=useState(false);
  const filePicker=useRef<HTMLInputElement>(null);
  const pending=useRef<AbortController|null>(null);
  const pendingFrame=useRef<Promise<File|null>|null>(null);
  const busy=!!work;
  const voice=useWalkVoice(text=>{ void respond(text,true) });
  const locked=busy||voice.listening;
  const show= (r:Spot)=><Location spot={r} buildings={buildings} places={places}/>;
  const bName=(id:string)=>nameOf(buildings.find(b=>b.id===id));
  const previousPlace=current&&!current.storageId&&current.buildingId===location.buildingId
    ?places.find(p=>p.id===location.storageId):undefined;
  const already=current&&[...rows,...items].find(r=>r.id!==current.id&&sameItem(r,current));

  // Keep only text drafts in this tab, never frames, media streams or raw speech.
  useEffect(()=>{
    let mounted=true;
    queueMicrotask(()=>{
      if(!mounted)return;
      try {
        const saved=walkCache.safeParse(JSON.parse(sessionStorage.getItem(cacheKey)||"null"));
        if(saved.success && Date.now()-saved.data.time<8*60*60*1000){
          const {rows,current,location}=saved.data;
          const valid=(r:Spot)=>(!r.buildingId||buildings.some(b=>b.id===r.buildingId))&&
            (!r.storageId||places.some(p=>p.id===r.storageId&&p.buildingId===r.buildingId));
          if(rows.every(valid)&&(!current||valid(current))&&valid(location)&& (current||rows.length)){
            setRows(rows);setCurrent(current);
            setLocation(initial.buildingId&&!current?initial:location);
            setMessage("Your unfinished walk is back.");
          }
        }
      } catch {setCached(false)}
      setLoaded(true);
    });
    return ()=>{mounted=false;pending.current?.abort()};
  },[cacheKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
    if(!loaded)return;
    try{
      if(rows.length||current)sessionStorage.setItem(cacheKey,JSON.stringify({rows,current,location,time:Date.now()}));
      else sessionStorage.removeItem(cacheKey);
    }catch{queueMicrotask(()=>setCached(false))}
  },[rows,current,location,cacheKey,loaded]);
  useEffect(()=>{
    if(!photo)return;
    const url=URL.createObjectURL(photo);
    queueMicrotask(()=>setPreview(url));
    return ()=>URL.revokeObjectURL(url);
  },[photo]);
  useEffect(()=>{
    if (!pendingPhotos) return;
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault(); e.returnValue=true};
    window.addEventListener("beforeunload",guard);
    return ()=>window.removeEventListener("beforeunload",guard);
  },[pendingPhotos]);

  function clearTurn(){
    voice.stop();pendingFrame.current=null;
    setSavePhoto(false);
    setPhoto(null);setPreview("");setNote("");setHeard("");setError("");setMessage("");setTextMode(false);
  }
  function announce(s:string){setMessage(s);voice.speak(s)}
  function switchView(next:View){
    if(busy)return;
    voice.stop();pendingFrame.current=null;
    if(next!=="walk")camera.stop();
    setView(next);setError("");window.scrollTo(0,0);
  }
  function edit(row:Observation,locationOnly=false){
    voice.stop(); setEditor({row,locationOnly});setError("");
  }
  function saveEdit(row:Observation){
    if(editor?.locationOnly){
      const {buildingId,storageId,spot}=row;
      setLocation({buildingId,storageId,spot});setMessage("Location set for the next scan.");
    }else if(rows.some(r=>r.id===row.id)){
      if(!ready(row)){setError("Add a storage spot before submitting.");}
      setRows(rows.map(r=>r.id===row.id?row:r));
    }else{setCurrent(row);setSent(0);setMessage("")}
    setEditor(null);
  }
  function displayDraft(r:Observation){
    setCurrent(r);setNote("");setTextMode(false);setMessage("");setError("");
    const duplicate=[...items,...rows].some(i=>i.id!==r.id&&sameItem(i,r));
    const answer=duplicate?"There’s already an item like this here. Check the storage spot.":question(r);
    voice.speak([r.name,r.observed,bName(r.buildingId),r.spot,answer].filter(Boolean).join(". "));
  }
  function keep(){
    if(!current||!ready(current)||already||rows.length>=30)return;
    const {buildingId,storageId,spot}=current;
    if (photo && savePhoto) setAttachments(old=>({...old,[current.id]:photo}));
    setRows([...rows,current]);setLocation({buildingId,storageId,spot});
    setCurrent(null);clearTurn();setSent(0);window.scrollTo(0,0);
    if(rows.length===29){switchView("review");announce("Your walk is full. Check these items before submitting.")}
    else announce("Added. I’ll use this spot for the next item.");
  }
  function removePhoto(id:string){
    setAttachments(old=>{
      const next={...old};
      delete next[id];
      return next;
    });
  }

  async function respond(raw:string,fromVoice=false,upload?:File){
    if(pending.current||!loaded)return;
    if(rows.length>=30&&!current){ switchView("review");return; }
    const text=stripSpace(raw).slice(0,800);
    voice.cancelSpeech();setError("");setMessage("");setSent(0);
    if(text)setHeard(text);
    if(current&&text){
      const count=correctedCount(text,current.observed);
      if(count){
        displayDraft({...current,observed:count,stock:undefined});return;
      }
      const building=findBuilding(text,buildings);
      const simple=text.toLowerCase().replace(/[.!?,]/g,"").trim();
      if(/^(cancel|discard|start over)$/.test(simple)){setCurrent(null);clearTurn();return}
      if(/^(yes|add|next|keep|add it|looks good|next item|save it|keep it)$/.test(simple)){
        if(ready(current)&&!already&&rows.length<30)keep();
        else announce(already?"This item is already listed here.":question(current));
        return;
      }
      if(building&&/^(?:the )?(?:(?:north|south|west(?: end)?|edinbu(?:rg|rgh))(?: building| campus)?|building (?:one|two|three|[123]))$/.test(simple)){
        displayDraft({...current,buildingId:building.id,spot:current.buildingId&&current.buildingId!==building.id?"":current.spot,storageId:null});
        return;
      }
      if(!current.spot&&current.buildingId&&!building&&text.length<=180&&
        !/\b(actually|count|correction|instead|rolls|boxes|change)\b/i.test(text)){
        displayDraft({...current,spot:text});return;
      }
      const c=categories.find(c=>c.toLowerCase()===simple);
      if(c){displayDraft({...current,category:c});return}
    }
    if(!ai){edit(current||freshItem(location));return}
    const controller=new AbortController();
    pending.current=controller;
    const timer=setTimeout(()=>controller.abort(),20000);
    try{
      let frame=current?null:photo;
      setWork("Preparing your scan…");
      if(!current&&!frame){
        if(upload)frame=await camera.prepare(upload);
        else if(fromVoice&&pendingFrame.current){
          frame=await pendingFrame.current;
          if(!frame)throw new Error("The camera wasn’t ready. Try again or type a description.");
        }else if(camera.active)frame=await camera.snap();
      }
      if(controller.signal.aborted)throw new Error("Scan stopped.");
      if(frame)setPhoto(frame);
      if(!text&&!frame){setError("Open the camera or tell me what you see.");return}
      const data=new FormData();
      data.set("mode","walk");data.set("description",text);
      if(frame)data.set("photo",frame);
      if(current){
        const {name,category,spot,observed,notes,buildingId}=current;
        data.set("previous",JSON.stringify({name,category,spot,observed,notes,building:bName(buildingId)}));
      }
      setWork(current?"Updating your item…":frame?"Identifying the item…":"Reading your note…");
      const response=await fetch("/api/inventory/draft",{method:"POST",body:data,headers:{"X-Steward-Draft":"1"},signal:controller.signal});
      const body=await response.json().catch(()=>null);
      if(controller.signal.aborted)throw new Error("Scan stopped.");
      if(!response.ok)throw new Error(body?.error||"Couldn’t reach Steward. Check your connection or add the item manually.");
      const result=walkFields.safeParse(body?.draft);
      if(!result.success)throw new Error("The draft was incomplete. Try again or enter it manually.");
      const item=combineDraft(current||freshItem(location),result.data,buildings);
      displayDraft(item);
    }catch(e){
      const msg=controller.signal.aborted?"Scan stopped. Your existing drafts are still here.":
        e instanceof TypeError?"Connection interrupted. Your walk is still here.":e instanceof Error?e.message:"Try again or add the item manually.";
      setError(msg);setNote(text);
    }finally{
      clearTimeout(timer);pending.current=null;pendingFrame.current=null;setWork("");
    }
  }

  function talk(){
    if(voice.listening){voice.listen();return}
    if(!voice.supported){setTextMode(true);return}
    setError("");setMessage("");
    pendingFrame.current=!current&&!photo&&camera.active?camera.snap().catch(()=>null):null;
    voice.listen();
  }
  async function send(){
    if(!rows.length||busy||current||tooLarge)return;
    setWork("Submitting your walk…");setError("");
    try{
      const records=rows.map(submission);
      const data=new FormData();
      if(attachmentBytes){
        data.set("rows",JSON.stringify(records));
        for(const {id} of rows) if(attachments[id]) data.set("photo:"+id,attachments[id]);
      }
      const result=await submitWalk(attachmentBytes ? data : records);
      if(!result.ok){setError(result.error);return}
      setSent(result.count);setRows([]);setAttachments({});setLocation(emptySpot);clearTurn();
      announce("Sent for review. Open Inventory to approve your items.");
    }catch{setError("Submission not confirmed. Retry this same walk or check Inventory before restarting.")}
    finally{setWork("")}
  }

  const voiceAction=voice.listening?"Finish speaking":current?"Reply":camera.active&&!photo?"Talk & scan":"Speak";
  const soundLabel=voice.muted?"Turn on spoken replies":"Mute spoken replies";
  const showPhoto=photo&&preview;
  const cameraOn=camera.active||camera.starting;
  const status=error||voice.message||camera.message||message;
  const issue=error||voice.message||camera.message;
  const takePhoto=<button className="sw-icon" disabled={locked} onClick={()=>filePicker.current?.click()} aria-label="Choose a photo" title="Choose a photo"><Glyph name="photo"/></button>;
  const mic=<button disabled={busy||!loaded} onClick={talk} className={voice.listening?"sw-live":"sw-action"}>
    <Glyph name={voice.listening?"stop":"mic"}/>{voiceAction}</button>;
  return <main className="sw">
    {editor&&<WalkEditor value={editor.row} locationOnly={editor.locationOnly} buildings={buildings}
      places={places} close={()=>setEditor(null)} save={saveEdit}/>}
    <header className="sw-head"><div className="sw-inner sw-between">
      <div className="sw-brand"><svg width="30" height="25" viewBox="0 0 34 26" aria-hidden="true"><path fill="#0c5343" d="M1 14 17 2v7L1 21z"/><path fill="#48bc92" d="M17 2 33 14v7L17 9z"/></svg>Steward <span>Assist</span></div>
      <div className="sw-line">
        {view!=="find"&&voice.canSpeak&&<button aria-label={soundLabel} title={soundLabel} className="sw-icon" onClick={voice.toggleMute}><Glyph name={voice.muted?"mute":"sound"}/></button>}
        <Link className="sw-icon" title="Back to inventory" aria-label="Back to inventory" href="/inventory" onClick={e=>{
          if(busy || (pendingPhotos && !window.confirm("Leave this walk? Photos will be lost unless you send them for review first."))){
            e.preventDefault();return;
          }
          camera.stop();voice.stop();
        }}><Glyph name="close"/></Link>
      </div>
    </div></header>
    <nav className="sw-nav" aria-label="Supply walk">
      {(["walk","review","find"] as const).map(v=><button key={v} disabled={busy} onClick={()=>switchView(v)} aria-current={view===v?"page":undefined}>
        <Glyph name={v==="walk"?"camera":v==="review"?"list":"find"}/>{v==="walk"?"Walk":v==="review"?"Review":"Find"}
        {v==="review"&&rows.length>0&&<b>{rows.length}</b>}</button>)}
    </nav>
    <div className="sw-inner sw-body">
      <div className="sw-layout" hidden={view!=="walk"}>
        <div className="sw-stage">
          <video muted playsInline autoPlay ref={camera.video} aria-label="Rear camera preview" />
          {!showPhoto&&!cameraOn&&<Shelf/>}
          {showPhoto&&<div className="sw-still" role="img" aria-label="Selected item" style={{backgroundImage:"url("+preview+")"}}/>}
          <div className="sw-frame" aria-hidden="true"><i/><i/><i/><i/></div>
          <div className="sw-stage-top">
            <span><Glyph name="pin"/>{orgName}</span>
            {cameraOn&&<button onClick={camera.stop} aria-label="Stop camera"><Glyph name="close"/>Camera off</button>}
          </div>
          <div className="sw-stage-bottom">{busy?work:voice.listening?"Listening…":showPhoto?"Captured frame":camera.starting?"Opening camera…":camera.active?"Live preview":"Camera off"}</div>
          {busy&&<div className="sw-beam"/>}
        </div>
        <section className="sw-panel">
          <div className="sw-between">
            <div className="sw-kicker"><span className={voice.speaking||voice.listening?"sw-bars moving":"sw-bars"} aria-hidden="true"><i/><i/><i/><i/><i/></span>{voice.listening?"Listening":current?"Steward Assist":"Supply walk"}</div>
            {current&&voice.canSpeak&&!voice.muted&&<button className="sw-link" disabled={locked} onClick={()=>voice.speak([summary(current),bName(current.buildingId),current.spot,question(current)].filter(Boolean).join(". "))}><Glyph name="sound"/>Replay</button>}
          </div>
          {!current?<><h1>{photo?"Check the photo":rows.length?"What’s next?":"What’s on this shelf?"}</h1>
            {!photo&&<p className="sw-copy">{!ai?"AI is unavailable. You can still add items manually.":camera.active?(voice.supported?"Point at one item. Tap Talk & scan, then say the count and where it goes.":"Point at one item. Dictate a note with your keyboard or tap Scan."):"Show me one item at a time. I’ll remember the spot until you change it."}</p>}
            <div className="sw-location">
              <button disabled={locked} onClick={()=>edit(freshItem(location),true)}><Glyph name="pin"/><span>{show(location)}</span></button>
              {location.buildingId&&<button disabled={locked} className="sw-icon" aria-label="Clear location" onClick={()=>{setLocation(emptySpot);setMessage("")}}><Glyph name="close"/></button>}
            </div>
          </>:<>
            <h1>{already?"Already here":question(current)}</h1>
            <div className="sw-card">
              <div className="sw-between"><strong>{current.name}</strong><button disabled={locked} className="sw-link" onClick={()=>edit(current)}><Glyph name="edit"/>Edit</button></div>
              <p>{[current.category,current.observed].filter(Boolean).join(" · ")}</p>
              {(current.buildingId||current.spot)&&<p className="sw-at">{show(current)}</p>}
              {previousPlace&&<button className="sw-link" disabled={locked}
                onClick={()=>displayDraft({...current,storageId:previousPlace.id})}>
                <Glyph name="pin"/>Keep in {previousPlace.label}
              </button>}
              {current.notes&&<p>{current.notes}</p>}
              {photo&&<label className="sw-line min-h-11 text-sm font-semibold">
                <input type="checkbox" className="size-5 accent-brand" checked={savePhoto} disabled={locked}
                  onChange={e=>setSavePhoto(e.target.checked)}/>
                Save item photo
              </label>}
            </div>
            {!current.buildingId?<div className="sw-grid">
              {buildings.map(b=><button key={b.id} className="sw-action" disabled={locked} onClick={()=>displayDraft({...current,buildingId:b.id})}>{nameOf(b)}</button>)}
            </div>:!current.spot?<form className="sw-line" onSubmit={e=>{
              e.preventDefault();const spot=String(new FormData(e.currentTarget).get("spot")).trim();
              if(spot)displayDraft({...current,spot});
            }}><input className="sw-input" aria-label="Storage spot" placeholder="Room, shelf or bin" name="spot" maxLength={180} required/><button className="sw-action" disabled={locked}>Set</button></form>
            :!current.category?<select aria-label="Category" className="sw-input" disabled={locked} value="" onChange={e=>displayDraft({...current,category:e.target.value as Observation["category"]})}>
              <option value="">Select category</option>{categories.map(c=><option key={c}>{c}</option>)}</select>:null}
            {already&&<p className="sw-warning">This item is already listed at that spot. Edit the location or discard this scan.</p>}
          </>}
          {work&&<div className="sw-between"><p role="status">{work}</p><button className="sw-link" onClick={()=>pending.current?.abort()}>Cancel</button></div>}
          {status&&!busy&&<p className={issue?"sw-warning":"sw-info"} role="status">{status}</p>}
          {heard&&!work&&<p className="sw-heard">“{heard}”</p>}
          {ai&&(textMode||!voice.supported||!!voice.message||!!error)&&(!current||!!current.spot||!current.buildingId||!!error)&&<form className="sw-line" onSubmit={e=>{e.preventDefault();void respond(note)}}>
            <input className="sw-input" aria-label="Note or correction" placeholder={current?"Your correction":"Type or dictate a note"} disabled={locked} value={note} maxLength={800} onChange={e=>setNote(e.target.value)}/>
            <button disabled={locked||!note.trim()} className="sw-action">Send</button>
          </form>}
          <div className="sw-controls">
          {current?<>
            {ready(current)&&!already&&rows.length<30&&<button className="sw-primary" disabled={locked} onClick={keep}><Glyph name="check"/>Add to walk</button>}
            <div className="sw-line">{ai&&voice.supported&&mic}
              {ai&&voice.supported&&(current.spot||!current.buildingId)&&<button className="sw-link" disabled={locked} onClick={()=>setTextMode(!textMode)}>Type</button>}
              <button disabled={busy} className="sw-link" onClick={()=>{setCurrent(null);clearTurn()}}>Discard</button></div>
          </>:<>
            {ai&&!cameraOn&&!photo&&<button className="sw-primary" disabled={locked||!loaded} onClick={()=>{voice.stop();setMessage("");setError("");voice.speak("Point at one item. "+(voice.supported?"Tap Talk and scan, then describe it.":"Tap Scan when ready."));void camera.start()}}><Glyph name="camera"/>Open camera</button>}
            {ai&&<div className="sw-line">
              {camera.active||photo?<button className="sw-primary" disabled={locked} onClick={()=>void respond(note)}><Glyph name="camera"/>{photo?"Retry":"Scan"}</button>:null}
              {voice.supported&&mic}
              {photo?<button className="sw-icon" aria-label="Discard photo" disabled={busy} onClick={clearTurn}><Glyph name="close"/></button>:takePhoto}
            </div>}
            <div className="sw-between">
              {ai&&voice.supported&&<button disabled={locked} className="sw-link" onClick={()=>setTextMode(!textMode)}>Type a note</button>}
              <button disabled={locked||rows.length>=30} className="sw-link" onClick={()=>edit(freshItem(location))}>Add manually</button>
            </div>
          </>}
          </div>
          {voice.listening&&<button className="sw-link" onClick={voice.stop}>Cancel listening</button>}
          {!cached&&<p className="sw-warning">Keep this page open. Draft recovery is unavailable.</p>}
          {ai&&<p className="sw-small">Scans send one photo and your note to Anthropic. Steward stores the photo only if you select Save item photo and send it for review. Voice uses your browser’s speech service. Keep people and private details out of view.</p>}
          <input hidden ref={filePicker} type="file" accept="image/*" aria-label="Supply photo" onChange={e=>{
            const file=e.target.files?.[0];e.target.value="";
            if(file){camera.stop();void respond(note,false,file)}
          }}/>
        </section>
      </div>
      {view==="review"&&<section className="sw-review">
        <div className="sw-kicker">Supply walk</div>
        <h1>{rows.length?"Review your walk":sent?"Sent for review":"Your walk is empty"}</h1>
        <p className="sw-copy">{sent?sent+" submitted. Only approved items will appear in Find.":rows.length?"Check the details before sending. Nothing here is in inventory yet.":"Tap Add to walk after each scan."}</p>
        {current&&<button className="sw-action" onClick={()=>switchView("walk")}>Finish current draft</button>}
        {rows.map(r=><div key={r.id} className="sw-card">
          <div className="sw-between"><strong>{r.name}</strong><button className="sw-link" disabled={busy} onClick={()=>edit(r)}>Edit</button></div>
          <p>{r.category}{r.observed&&" · "+r.observed}</p><p>{show(r)}</p>{r.notes&&<p>{r.notes}</p>}
          {attachments[r.id]&&<div className="sw-line">
            <PhotoPreview file={attachments[r.id]} name={r.name}/>
            <button className="sw-link" disabled={busy} onClick={()=>removePhoto(r.id)}>Remove photo</button>
          </div>}
          {!ready(r)&&<p className="sw-warning">Edit this item to complete its details.</p>}
          <button disabled={busy} className="sw-link" onClick={()=>{if(window.confirm("Remove this draft from your walk?")){setRows(rows.filter(i=>i.id!==r.id));removePhoto(r.id);setError("")}}}>Remove</button>
        </div>)}
        {error&&<p role="alert" className="sw-warning">{error}</p>}
        {tooLarge&&<p className="sw-warning" role="alert">These photos total {(attachmentBytes/1000000).toFixed(1)} MB. Remove a photo to bring this walk under 18 MB.</p>}
        {rows.length>0&&<button className="sw-primary" disabled={busy||!!current||tooLarge||!rows.every(ready)} onClick={send}>
          {work||"Send "+rows.length+" for review"}</button>}
        {sent>0&&<Link className="sw-primary" href="/inventory?mode=review">Open inventory review</Link>}
        <button disabled={busy} className="sw-action" onClick={()=>switchView("walk")}>Back to walk</button>
        <p className="sw-small">Unsent text drafts stay in this tab for up to 8 hours. Selected photos go to inventory when submitted. They disappear if you leave or refresh before submitting. Steward does not save audio.</p>
      </section>}
      {view==="find"&&<WalkFind items={items} places={places} buildings={buildings}/>}
    </div>
  </main>
}
