"use client";

import { useEffect, useRef, useState } from "react";
import { useWalkCamera } from "../use-walk-camera";
import { useWalkVoice } from "../use-walk-voice";
import { Icon } from "../icon";
import { buttonClass, secondaryButtonClass as secondary, inputClass, Card } from "../ui";
import type { Capture } from "./queue";

type Props = {
  rooms: {id:string; label:string}[];
  defaultRoom: string;
  ai: boolean;
  active: boolean;
  add: (capture: Capture, separate: boolean) => void;
  onDirty: (dirty:boolean) => void;
};

function Thumb({file, drop}: {file:File; drop:()=>void}) {
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (img.current) img.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <div className="relative">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img ref={img} alt="Photo ready to save" className="size-20 rounded-lg object-cover" />
    <button type="button" aria-label="Remove photo" onClick={drop}
      className="absolute -top-1 -right-1 grid size-9 place-items-center rounded-full bg-slate-900 text-white"><Icon name="close" /></button>
  </div>;
}

export function FindingCapture({rooms, defaultRoom, ai, active, add, onDirty}: Props) {
  const [photos, setPhotos] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [locationId, setLocationId] = useState(defaultRoom);
  const [separate, setSeparate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const roomLabel = useRef<HTMLLabelElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const native = useRef<HTMLInputElement>(null);
  const {active: cameraOn, starting, message: cameraMessage, video, start, stop: stopCamera, prepare, snap} = useWalkCamera();
  const voice = useWalkVoice(text => {
    setNote(old => [old,text].filter(Boolean).join(" ").slice(0,2000));
  });
  const {stop:stopVoice} = voice;
  const live = cameraOn || starting;
  const dirty = !!(photos.length || note.trim() || busy || voice.listening);
  useEffect(() => { onDirty(dirty); }, [dirty,onDirty]);
  useEffect(() => {
    if (!active) { stopCamera(); stopVoice(); }
  }, [active,stopCamera,stopVoice]);

  // Leave the camera and primary actions in reach even with mobile browser chrome.
  useEffect(() => {
    if (cameraOn && window.innerWidth < 768) roomLabel.current?.scrollIntoView({block:"start"});
  }, [cameraOn]);

  async function collect(files?: FileList | null) {
    if (busy || files?.length === 0) return;
    const batch = files ? Array.from(files) : null;
    if (photos.length + (batch?.length ?? 1) > 12) {
      setError("Save up to 12 photos at a time.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const next: File[] = [];
      if (batch) {
        for (const file of batch) next.push(await prepare(file));
      } else next.push(await snap());
      setPhotos(old => [...old, ...next]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Try another photo.");
    } finally { setBusy(false); }
  }

  function save(useAI: boolean) {
    if (busy || voice.listening || (!photos.length && !note.trim())) return;
    add({photos, note:note.trim(), locationId, ai:useAI}, separate);
    setPhotos([]); setNote(""); setSeparate(false); setError(""); stopVoice();
  }

  const disabled = busy || voice.listening;
  const count = separate && photos.length > 1 ? photos.length : 1;
  const ready = !disabled && !!(photos.length || note.trim());
  return <Card className="space-y-3 p-4">
    <label ref={roomLabel} className="block scroll-mt-20 text-sm font-semibold">Room
      <select aria-label="Room" className={inputClass+" mt-1"} value={locationId}
        onChange={e=>setLocationId(e.target.value)}>
        <option value="">{ai ? "Choose or say the room" : "Choose a room"}</option>
        {rooms.map(r=><option value={r.id} key={r.id}>{r.label}</option>)}
      </select>
    </label>
    <div hidden={!live} className="relative overflow-hidden rounded-xl bg-slate-900">
      <video ref={video} muted autoPlay playsInline aria-label="Rear camera preview" className="aspect-video w-full object-contain" />
      <button className="absolute top-2 right-2 flex min-h-11 items-center gap-1 rounded-full bg-slate-900/85 px-3 text-sm text-white"
        onClick={stopCamera}><Icon name="close" />Close</button>
    </div>
    <div className="grid grid-cols-2 gap-2">
      {live ? <button disabled={disabled || !cameraOn} className={buttonClass} onClick={()=>void collect()}>
        <Icon name="camera"/>{starting ? "Opening…" : "Snap photo"}</button> :
        <button className={secondary} disabled={disabled} onClick={()=>void start()}><Icon name="camera"/>Open camera</button>}
      <button disabled={disabled} className={secondary} onClick={()=>library.current?.click()}>Choose photos</button>
    </div>
    {!live && <button className="block min-h-8 text-sm font-medium text-brand underline" disabled={disabled}
      onClick={()=>native.current?.click()}>Take photo with phone camera</button>}
    {[false,true].map(multiple=><input key={String(multiple)} hidden type="file" ref={multiple ? library : native}
      name={multiple ? "library" : "camera"} capture={multiple ? undefined : "environment"} accept="image/*" multiple={multiple}
      onChange={e=>{if(e.target.files?.length){stopCamera(); void collect(e.target.files)} e.target.value=""}}/>)}
    {photos.length>0 && <div className="flex flex-wrap gap-2">{photos.map((file,i)=>
      <Thumb key={i} file={file} drop={()=>setPhotos(old=>old.filter(f=>f!==file))}/>)}</div>}
    {photos.length>1 && <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" className="size-5" checked={separate} onChange={e=>setSeparate(e.target.checked)}/>
      Each photo is a separate issue
    </label>}
    {voice.supported && <button disabled={busy} className={(voice.listening ? buttonClass : secondary)+" w-full"} onClick={()=>{
      if (!voice.listening && cameraOn && !photos.length) void collect();
      voice.listen();
    }}><Icon name="mic"/>{voice.listening ? "Finish speaking" : cameraOn && !photos.length ? "Snap & speak" : "Dictate note"}</button>}
    {voice.listening && <button className="min-h-9 text-sm text-brand" onClick={stopVoice}>Cancel dictation</button>}
    <textarea className={inputClass} aria-label="Description" maxLength={2000} rows={2} value={note} onChange={e=>setNote(e.target.value)}
      placeholder={count>1 ? "Shared note for these issues" : "Type or dictate the issue, who, priority and deadline."}/>
    {busy && <p role="status" className="text-sm">Preparing photo…</p>}
    {(error||cameraMessage||voice.message) && <p role="alert" className="text-sm text-amber-900">{error||voice.message||cameraMessage}</p>}
    {ai && count>6 && <p role="alert" className="text-sm text-amber-900">AI can draft six issues per minute. Save this set without AI or select fewer photos.</p>}
    <div className={"space-y-2 rounded-lg bg-white py-1 "+(ready ? "sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-10 lg:static" : "")}>
    {ai && <p className="text-xs text-slate-600">AI sends the note and first photo of each issue to Anthropic. Keep people and private information out of view.</p>}
    <button className={buttonClass+" w-full !py-3.5"} disabled={!ready || (ai && count>6)} onClick={()=>save(ai)}>
      <Icon name="check"/>{ai ? (count>1 ? "Save & draft "+count+" issues" : "Save & draft") : count>1 ? "Save "+count+" issues" : "Save item"}
    </button>
    </div>
    {ai && <button className="block min-h-9 w-full text-sm font-medium text-brand disabled:text-slate-500"
      disabled={!ready} onClick={()=>save(false)}>Save without AI</button>}
    <p className="text-xs text-slate-500">{voice.supported ? "Dictation uses your browser’s speech service. You can also use the keyboard mic." : "To dictate, tap the description and use your keyboard mic."}</p>
  </Card>;
}
