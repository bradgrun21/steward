"use client";

import Link from "next/link";
import { GroupSummary } from "@/components/nested-list";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { WorkspaceBack } from "@/components/workspace-back";
import { useWalkCamera } from "@/components/use-walk-camera";
import { useWalkVoice } from "@/components/use-walk-voice";
import { WalkFind } from "@/components/walk-find";
import { CountEditor, UnitEditor } from "@/app/(app)/inventory/inventory-shared";
import { saveScannedCount, submitWalk } from "@/app/actions/walk-submit";
import { categories, cleanInventoryUnit, countLabel, MAX_COUNT, type Building, type Item } from "@/lib/inventory";
import type { StoragePlace } from "@/lib/inventory-data";
import { correctedCount, combineDraft, emptySpot, findBuilding, freshItem, ready, submission, walkCache, walkFields,
  applyScanEdits, scanMatch, stockDetails, type Observation, type ScanEdits, type Spot } from "@/lib/supply-walk";
import { Glyph, Shelf, WalkEditor } from "./parts";

type Props = {scope:string; initial:Spot; cacheKey:string; orgName:string; buildings:Building[]; places:StoragePlace[]; items:Item[]; ai:boolean};
type View = "walk" | "find";
const nameOf=(b?:Building)=>b?.name.split(" (")[0]||"";
const summary=(r:Observation)=>[r.name,r.observed].filter(Boolean).join(". ");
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

export default function SupplyWalk({scope,initial,cacheKey,orgName,buildings,places,items,ai}:Props){
  const camera=useWalkCamera();
  const [view,setView]=useState<View>("walk");
  const [location,setLocation]=useState<Spot>(initial);
  // Prior versions queued multiple rows. Bring them back one at a time, only on request.
  const [rows,setRows]=useState<Observation[]>([]);
  const [draft,setDraft]=useState<Observation|null>(null);
  const [edits,setEdits]=useState<ScanEdits>({});
  const current=useMemo(()=>draft && applyScanEdits(draft, edits, items),[draft, edits, items]);
  const [editor,setEditor]=useState<{row:Observation;locationOnly:boolean}|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [photo,setPhoto]=useState<File|null>(null);
  const [savePhoto,setSavePhoto]=useState(false);
  const saving=useRef(false);
  const [preview,setPreview]=useState("");
  const [note,setNote]=useState("");
  const [heard,setHeard]=useState("");
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [work,setWork]=useState("");
  const [saved,setSaved]=useState(0);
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
  const match=useMemo(()=>current ? scanMatch(current, items) : null,[current,items]);
  const target=match?.target;
  const blocked=!!match?.matches.length && !target;
  const values=target ?? (current ? stockDetails(current) : {quantity:null, unit:"", ...edits});
  const pendingPhoto=!!(photo && savePhoto && !match?.matches.length);
  const activeUnit=target?.fixedUnit || (edits.unit ?? values.unit);
  const unitValid=!activeUnit.trim() || !!cleanInventoryUnit(activeUnit);
  const canSave=!!current && unitValid && !blocked && (target ? values.quantity !== null : ready(current));

  function changeStock(patch: ScanEdits) {
    if (patch.quantity != null && (!Number.isInteger(patch.quantity) || patch.quantity<0 || patch.quantity>MAX_COUNT)) return;
    setEdits(old=>({...old, ...patch, ...(target?.fixedUnit ? {unit:target.fixedUnit} : {})}));
    setError("");
  }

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
            setRows(rows);setDraft(current);
            setLocation(initial.buildingId&&!current?initial:location);
            setMessage("Unfinished items restored. Save or discard each one.");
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
    if (!pendingPhoto) return;
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault(); e.returnValue=true};
    window.addEventListener("beforeunload",guard);
    return ()=>window.removeEventListener("beforeunload",guard);
  },[pendingPhoto]);

  function clearTurn(){
    voice.stop();pendingFrame.current=null;
    setSavePhoto(false);setEdits({});
    setPhoto(null);setPreview("");setNote("");setHeard("");setError("");setMessage("");setTextMode(false);
  }
  function announce(s:string){setMessage(s);voice.speak(s)}
  function switchView(next:View){
    if(busy)return;
    voice.stop();pendingFrame.current=null;
    if(next!=="walk")camera.stop();
    setView(next);setError("");window.scrollTo(0,0);
  }
  function beforeExit(e:MouseEvent) {
    if(e.defaultPrevented||e.button||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
    if(busy || (pendingPhoto && !window.confirm("Leave this walk? Your unsaved photo will be lost."))){
      e.preventDefault();return;
    }
    camera.stop();voice.stop();
  }
  function edit(row:Observation,locationOnly=false){
    voice.stop(); setEditor({row,locationOnly});setError("");
  }
  function saveEdit(row:Observation){
    if(editor?.locationOnly){
      const {buildingId,storageId,spot}=row;
      setLocation({buildingId,storageId,spot});setMessage("Location set for the next scan.");
    }else{
      setDraft(row);setEdits({});setMessage("");
    }
    setEditor(null);
  }
  function displayDraft(r:Observation){
    if(current) setEdits({});
    setDraft(r);setNote("");setTextMode(false);setMessage("");setError("");
    const result=scanMatch(r,items);
    const answer=result.target?"Already here. Set the new count.":result.matches.length?
      "More than one possible match. Check inventory.":question(r);
    voice.speak([r.name,r.observed,bName(r.buildingId),r.spot,answer].filter(Boolean).join(". "));
  }

  async function saveNext(){
    if (!current || !canSave || target?.quantity===null || saving.current || pending.current) return;
    saving.current=true;
    voice.stop();setError("");setMessage("");setWork("Saving…");
    try {
      const records=[submission(current)];
      const data=new FormData();
      if (pendingPhoto && photo) {
        data.set("rows",JSON.stringify(records));
        data.set("photo:"+current.id,photo);
      }
      const result=target ? await saveScannedCount({
        itemId:target.item.id, revision:target.item.revision, spotIndex:target.spotIndex,
        quantity:target.quantity, unit:target.unit.trim(),
      }) : await submitWalk(pendingPhoto ? data : records);
      if (!result.ok) { setError(result.error);return; }
      const {buildingId,storageId,spot}=current;
      setLocation({buildingId,storageId,spot});
      setDraft(null);clearTurn();setSaved(n=>n+1);window.scrollTo(0,0);
      const label=values.quantity===null?"":" · "+countLabel(values.quantity,values.unit);
      setMessage((target?"Updated ":"Saved ")+current.name+label);
      voice.speak(target?"Count updated.":"Saved. Ready for the next item.");
    } catch {
      setError("Save unconfirmed. Check your connection and retry this item.");
    } finally {
      saving.current=false;setWork("");
    }
  }

  function recover(row: Observation){
    if (current || photo || locked) return;
    clearTurn();setDraft(row);setRows(old=>old.filter(item=>item.id!==row.id));
    window.scrollTo(0,0);
  }

  async function respond(raw:string,fromVoice=false,upload?:File){
    if(pending.current||saving.current||!loaded)return;
    const text=stripSpace(raw).slice(0,800);
    voice.cancelSpeech();setError("");setMessage("");
    if(text)setHeard(text);
    if(current&&text){
      const count=correctedCount(text,current.observed);
      if(count){
        displayDraft({...current,observed:count,stock:undefined});return;
      }
      const building=findBuilding(text,buildings);
      const simple=text.toLowerCase().replace(/[.!?,]/g,"").trim();
      if(/^(cancel|discard|start over)$/.test(simple)){setDraft(null);clearTurn();return}
      if (/^(save|save it|save item|save and next|add to inventory|update count)$/.test(simple)) {
        if (canSave && (target ? simple==="update count" : simple!=="update count")) await saveNext();
        else announce(target?"Check the quantity, then tap Update count.":blocked?"Open this item in inventory.":question(current));
        return;
      }
      if (/^(yes|add|next|keep|add it|looks good|next item|keep it)$/.test(simple)) {
        announce(target?"Say update count to change this item.":canSave?"Say save to put this in inventory.":question(current));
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
    if(!ai){edit(current||applyScanEdits(freshItem(location),edits));return}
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
      <div className="sw-line">
        {view==="find" ? <button type="button" className="sw-back" onClick={()=>switchView("walk")}>
          <Glyph name="back"/>Back to scan
        </button> : <WorkspaceBack className="sw-back" scope={scope} onClick={beforeExit}/>}
        <div className="sw-brand"><svg width="30" height="25" viewBox="0 0 34 26" aria-hidden="true"><path fill="#0c5343" d="M1 14 17 2v7L1 21z"/><path fill="#48bc92" d="M17 2 33 14v7L17 9z"/></svg><b>Steward</b><span>Inventory</span></div>
      </div>
      {view!=="find"&&voice.canSpeak&&<button aria-label={soundLabel} title={soundLabel} className="sw-icon" onClick={voice.toggleMute}><Glyph name={voice.muted?"mute":"sound"}/></button>}
    </div></header>
    <nav className="sw-nav" aria-label="Supply walk">
      {(["walk","find"] as const).map(v=><button key={v} disabled={busy} onClick={()=>switchView(v)} aria-current={view===v?"page":undefined}>
        <Glyph name={v==="walk"?"camera":"find"}/>{v==="walk"?"Scan":"Find"}</button>)}
    </nav>
    <div className="sw-inner sw-body" onClickCapture={e=>{
      if(e.target instanceof Element && e.target.closest("a[href]"))beforeExit(e);
    }}>
      <div className="sw-layout" hidden={view!=="walk"}>
        <div className="sw-capture">
        <div className="sw-stage">
          <video muted playsInline autoPlay ref={camera.video} aria-label="Rear camera preview" />
          {!showPhoto&&!cameraOn&&<Shelf/>}
          {showPhoto&&<div className="sw-still" role="img" aria-label="Selected item" style={{backgroundImage:"url("+preview+")"}}/>}
          <div className="sw-frame" aria-hidden="true"><i/><i/><i/><i/></div>
          <div className="sw-stage-top">
            <span><Glyph name="pin"/>{orgName}</span>
            {cameraOn&&<button onClick={camera.stop}><Glyph name="stop"/>Stop camera</button>}
          </div>
          <div className="sw-stage-bottom">{busy?work:voice.listening?"Listening…":showPhoto?"Photo captured":camera.starting?"Opening camera…":camera.active?"Live preview":"Camera off"}</div>
          {busy&&<div className="sw-beam"/>}
        </div>
        {(current||photo)&&!editor&&<fieldset className="sw-stock" disabled={!!current&&locked}>
          <div>
            <span>Quantity on hand</span>
            <CountEditor value={values.quantity} onChange={quantity=>changeStock({quantity})}/>
          </div>
          <UnitEditor value={activeUnit} readOnly={!!target?.fixedUnit} onChange={unit=>changeStock({unit})}/>
        </fieldset>}
        </div>
        <section className="sw-panel">
          <div className="sw-between">
            <div className="sw-kicker"><span className={voice.speaking||voice.listening?"sw-bars moving":"sw-bars"} aria-hidden="true"><i/><i/><i/><i/><i/></span>{voice.listening?"Listening":current?"Review item":"Supply walk"}</div>
            {current&&voice.canSpeak&&!voice.muted&&<button className="sw-link" disabled={locked} onClick={()=>voice.speak([summary(current),bName(current.buildingId),current.spot,question(current)].filter(Boolean).join(". "))}><Glyph name="sound"/>Replay</button>}
          </div>
          {!current?<><h1>{photo?"Check the photo":saved?"What’s next?":"What’s on this shelf?"}</h1>
            {!photo&&<p className="sw-copy">{!ai?"AI is unavailable. You can still add items manually.":camera.active?(voice.supported?"Point at one item. Tap Talk & scan, then say the count and where it goes.":"Point at one item. Dictate a note with your keyboard or tap Scan."):"Show me one item at a time. I’ll remember the spot until you change it."}</p>}
            <div className="sw-location">
              <button disabled={locked} onClick={()=>edit(freshItem(location),true)}><Glyph name="pin"/><span>{show(location)}</span></button>
              {location.buildingId&&<button disabled={locked} className="sw-icon" aria-label="Clear location" onClick={()=>{setLocation(emptySpot);setMessage("")}}><Glyph name="close"/></button>}
            </div>
          </>:<>
            <div className="sw-card">
              <div className="sw-between"><h1>{current.name}</h1><button disabled={locked} className="sw-link" onClick={()=>edit(current)}><Glyph name="edit"/>Edit</button></div>
              {current.category&&<p>{current.category}</p>}
              {current.observed && !target && values.quantity===null&&<p>Observed “{current.observed}”. Set the count above, or keep this in notes.</p>}
              {(current.buildingId||current.spot)&&<p className="sw-at">{show(current)}</p>}
              {previousPlace&&<button className="sw-link" disabled={locked}
                onClick={()=>displayDraft({...current,storageId:previousPlace.id})}>
                <Glyph name="pin"/>Keep in {previousPlace.label}
              </button>}
              {current.notes&&<p>{current.notes}</p>}
              {photo&&!match?.matches.length&&<label className="sw-line min-h-11 text-sm font-semibold">
                <input type="checkbox" className="size-5 accent-brand" checked={savePhoto} disabled={locked}
                  onChange={e=>setSavePhoto(e.target.checked)}/>
                Save item photo
              </label>}
            </div>
            {!blocked&&!target&&!ready(current)&&<p className="font-semibold">{question(current)}</p>}
            {target?<div className="sw-info">
              <div className="sw-between"><strong>Current stock · {countLabel(target.previous,target.item.unit)}</strong>
                <Link className="sw-link shrink-0 underline" href={"/inventory?item="+target.item.id}>Open item</Link></div>
              <p>{!target.fixedUnit && target.item.extraStock.length > 0
                ? "The count is for this spot. All storage spots share the same unit."
                : "Only this spot’s count will change. The photo stays the same."}</p>
            </div>:blocked?<div className="sw-warning">
              <p>There’s an existing entry at this spot. Check inventory or change the location.</p>
              {match?.matches.map(item=><Link className="sw-link mr-2 underline" key={item.id}
                href={"/inventory?item="+item.id}>{item.name}</Link>)}
            </div>:!current.buildingId?<div className="sw-grid">
              {buildings.map(b=><button key={b.id} className="sw-action" disabled={locked} onClick={()=>displayDraft({...current,buildingId:b.id})}>{nameOf(b)}</button>)}
            </div>:!current.spot?<form className="sw-line" onSubmit={e=>{
              e.preventDefault();const spot=String(new FormData(e.currentTarget).get("spot")).trim();
              if(spot)displayDraft({...current,spot});
            }}><input className="sw-input" aria-label="Storage spot" placeholder="Room, shelf or bin" name="spot" maxLength={180} required/><button className="sw-action" disabled={locked}>Set</button></form>
            :!current.category?<select aria-label="Category" className="sw-input" disabled={locked} value="" onChange={e=>displayDraft({...current,category:e.target.value as Observation["category"]})}>
              <option value="">Select category</option>{categories.map(c=><option key={c}>{c}</option>)}</select>:null}
            {target?.mismatch&&<p role="alert" className="sw-warning">This item is counted in {target.unit}. Enter the count in that unit to update it.</p>}
          </>}
          {work&&<div className="sw-between"><p role="status">{work}</p>{work!=="Saving…"&&<button className="sw-link" onClick={()=>pending.current?.abort()}>Cancel</button>}</div>}
          {error&&!busy&&<p className="sw-warning" role="alert">{error}</p>}
          {current&&!blocked&&<button className="sw-primary" disabled={locked||!canSave} onClick={()=>void saveNext()}>
              <Glyph name="check"/>{target?"Update count":"Save & next"}
          </button>}
          {status&&!busy&&!error&&<p className={issue?"sw-warning":"sw-info"} role="status">{status}</p>}
          {heard&&!work&&<p className="sw-heard">“{heard}”</p>}
          {ai&&(textMode||!voice.supported||!!voice.message||!!error)&&(!current||!!current.spot||!current.buildingId||!!error)&&<form className="sw-line" onSubmit={e=>{e.preventDefault();void respond(note)}}>
            <input className="sw-input" aria-label="Note or correction" placeholder={current?"Your correction":"Type or dictate a note"} disabled={locked} value={note} maxLength={800} onChange={e=>setNote(e.target.value)}/>
            <button disabled={locked||!note.trim()} className="sw-action">Send</button>
          </form>}
          <div className="sw-controls">
          {current?<>
            <div className="sw-line">{ai&&voice.supported&&mic}
              {ai&&voice.supported&&(current.spot||!current.buildingId)&&<button className="sw-link" disabled={locked} onClick={()=>setTextMode(!textMode)}>Type</button>}
              <button disabled={busy} className="sw-link" onClick={()=>{setDraft(null);clearTurn()}}>Discard</button></div>
          </>:<>
            {ai&&!cameraOn&&!photo&&<button className="sw-primary" disabled={locked||!loaded} onClick={()=>{voice.stop();setMessage("");setError("");voice.speak("Point at one item. "+(voice.supported?"Tap Talk and scan, then describe it.":"Tap Scan when ready."));void camera.start()}}><Glyph name="camera"/>Open camera</button>}
            {ai&&<div className="sw-line">
              {camera.active||photo?<button className="sw-primary" disabled={locked} onClick={()=>void respond(note)}><Glyph name="camera"/>{photo?"Retry":"Scan"}</button>:null}
              {voice.supported&&mic}
              {photo?<button className="sw-icon" aria-label="Discard photo" disabled={busy} onClick={clearTurn}><Glyph name="close"/></button>:takePhoto}
            </div>}
            <div className="sw-between">
              {ai&&voice.supported&&<button disabled={locked} className="sw-link" onClick={()=>setTextMode(!textMode)}>Type a note</button>}
              <button disabled={locked||!loaded} className="sw-link" onClick={()=>edit(applyScanEdits(freshItem(location),edits))}>Add manually</button>
            </div>
          </>}
          </div>
          {voice.listening&&<button className="sw-link" onClick={voice.stop}>Cancel listening</button>}
          {rows.length>0&&!current&&!photo&&<details className="sw-card">
            <GroupSummary compact icon="inventory" title="Unfinished items" count={rows.length} />
            <p>Open each item to save or discard it. Photos from an earlier session aren’t kept.</p>
            {rows.map(row=><div key={row.id} className="border-t border-slate-200 py-2">
              <strong>{row.name}</strong><p>{show(row)}</p>
              <div className="sw-between">
                <button className="sw-link" disabled={locked} onClick={()=>recover(row)}>Open draft</button>
                <button className="sw-link" disabled={locked} onClick={()=>{
                  if(window.confirm("Discard this unfinished item?"))setRows(old=>old.filter(r=>r.id!==row.id));
                }}>Discard draft</button>
              </div>
            </div>)}
          </details>}
          {!cached&&<p className="sw-warning">Keep this page open. Draft recovery is unavailable.</p>}
          {ai&&<p className="sw-small">Scans send one photo and your note to Anthropic. To keep a new item’s photo, select Save item photo before saving. Voice uses your browser’s speech service. Keep people and private details out of view.</p>}
          <input hidden ref={filePicker} type="file" accept="image/*" aria-label="Supply photo" onChange={e=>{
            const file=e.target.files?.[0];e.target.value="";
            if(file){camera.stop();void respond(note,false,file)}
          }}/>
        </section>
      </div>
      {view==="find"&&<WalkFind items={items} places={places} buildings={buildings}/>}
    </div>
  </main>
}
