"use client";
import { useEffect, useRef, useState } from "react";
import { categories, cleanInventoryUnit, unitError, type Building } from "@/lib/inventory";
import type { StoragePlace } from "@/lib/inventory-data";
import { stockDetails, type Observation } from "@/lib/supply-walk";

const symbols = {
  back: "M15 5l-7 7 7 7",
  camera: "M8 6l2-3h4l2 3h4q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V8q0-2 2-2z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  mic: "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4M9 22h6",
  photo: "M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2 M3 17l6-6 4 4 3-3 5 5 M16 8h.2",
  pin: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  sound: "M11 4L5 9H2v6h3l6 5z M15 8q4 4 0 8 M18 5q7 7 0 14",
  mute: "M11 4L5 9H2v6h3l6 5z M16 9l6 6m0-6l-6 6",
  close: "M6 6l12 12M18 6L6 18", check: "M5 12l4 4 10-10",
  list: "M9 4H6q-2 0-2 2v13q0 2 2 2h12q2 0 2-2V6q0-2-2-2h-3 M9 3h6v4H9z M8 14l3 3 5-6",
  edit: "M4 16L16 4q1-1 2 0l2 2q1 1 0 2L8 20l-5 1z M14 6l4 4",
  find: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5",
  stop: "M5 5h14v14H5z",
};
export function Glyph({name}:{name:keyof typeof symbols}) {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill={name==="stop"?"currentColor":"none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={symbols[name]}/></svg>;
}

export function Shelf() {
  return <svg viewBox="0 0 310 175" className="sw-shelf" aria-hidden="true">
    <defs>
      <linearGradient id="sw-paper" x2="1" y2=".7"><stop stopColor="#fff"/><stop offset="1" stopColor="#b9dacf"/></linearGradient>
      <linearGradient id="sw-bottle"><stop stopColor="#66d9b0"/><stop offset="1" stopColor="#209070"/></linearGradient>
    </defs>
    <ellipse cx="155" cy="148" rx="133" ry="11" fill="#082d25" opacity=".55"/>
    <path d="M35 132H276V143H35Z" fill="#8db5a5"/><path d="M35 132H276V137H35Z" fill="#cfe7db"/>
    <path d="M60 62l33-14 45 9-34 16z" fill="#ffdca0"/><path d="M60 62l44 9v61H60Z" fill="#d69752"/><path d="M104 71l34-14v75h-34z" fill="#b77b3e"/>
    <path d="M74 56l13-5 31 13-9 5z" fill="#faedc9"/><path d="M67 83l22 3v13l-22-2z" fill="#fff1d6"/>
    <path d="M224 55h14v14c0 7 14 15 14 27v31q0 5-6 5h-30q-6 0-6-6V96c0-12 14-21 14-27Z" fill="url(#sw-bottle)"/>
    <path d="M218 58V45q0-4 5-4h24l10 6v7h-17v4z" fill="#b7e8d5"/><path d="M245 54l5 14" stroke="#72d9b4" strokeWidth="4"/>
    <rect x="217" y="93" width="28" height="22" rx="5" fill="#edffef"/>
    {[[159,54],[133,104],[189,104]].map(([x,y])=><g key={x}><circle cx={x} cy={y} r="28" fill="url(#sw-paper)"/><circle cx={x} cy={y} r="9" fill="#8e6742"/><circle cx={x+1} cy={y+1} r="6.5" fill="#583e2d"/></g>)}
  </svg>;
}

export function WalkEditor({ value, buildings, places, save, close, locationOnly }: {
  value: Observation; buildings:Building[]; places:StoragePlace[]; save:(next:Observation)=>void; close:()=>void; locationOnly:boolean;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=dialog.current!; el.showModal();return ()=>el.close()},[]);
  const [building,setBuilding]=useState(value.buildingId);
  const {quantity, unit}=stockDetails(value);
  const list=places.filter(p=>p.buildingId===building);
  return <dialog ref={dialog} onCancel={close} className="sw-dialog" aria-labelledby="walk-edit-title">
    <form className="sw-form" onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      const storageId=String(data.get("storageId")||"")||null;
      const selected=places.find(p=>p.id===storageId);
      const spot=String(data.get("spot")||"").trim() || selected?.name || "";
      const next={...value,spot,storageId,buildingId:String(data.get("buildingId"))};
      if(!locationOnly){
        next.name=String(data.get("name")).trim();
        next.category=String(data.get("category")) as Observation["category"];
        next.notes=String(data.get("notes")).trim();
        const count = String(data.get("quantity")).trim();
        const unit = cleanInventoryUnit(String(data.get("unit")));
        next.stock = {quantity: count ? Number(count) : null, unit};
        next.observed = count ? [count, unit].filter(Boolean).join(" ") : quantity === null ? value.observed : "";
      }
      save(next);
    }}>
      <div className="sw-between sw-edit-head">
        <button type="button" className="sw-back" onClick={close}><Glyph name="back"/>Cancel</button>
        <h2 id="walk-edit-title">{locationOnly?"Where are you?":"Item details"}</h2>
      </div>
      {!locationOnly&&<>
        <label>Item<input required name="name" maxLength={120} defaultValue={value.name}/></label>
        <label>Category<select required name="category" defaultValue={value.category}><option value="">Select…</option>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
        <div className="sw-pair">
          <label>Quantity on hand<input name="quantity" inputMode="numeric" pattern="[0-9]{1,6}" maxLength={6}
            title="Use a whole number from 0 to 999999." defaultValue={quantity ?? ""} placeholder="Unknown"/></label>
          <label>Counted in<input name="unit" maxLength={24} defaultValue={unit} placeholder="e.g. boxes"
            onChange={e=>e.target.setCustomValidity(e.target.value.trim() && !cleanInventoryUnit(e.target.value) ? unitError : "")}/></label>
        </div>
        {quantity === null && value.observed && <p className="sw-small">Observed “{value.observed}”. Enter the exact count above or keep this in notes.</p>}
      </>}
      <label>Building<select required name="buildingId" defaultValue={value.buildingId} onChange={e=>{
        const f=e.currentTarget.form!;
        const options=f.elements.namedItem("storageId") as HTMLSelectElement;
        options.value="";
        setBuilding(e.target.value);
        if(value.buildingId)(f.elements.namedItem("spot") as HTMLInputElement).value="";
      }}><option value="">Select building</option>{buildings.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label hidden={!list.length}>Storage location<select name="storageId" defaultValue={value.storageId||""}>
        <option value="">Use my description</option>{list.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}
      </select></label>
      <label>Room, shelf or spot<input name="spot" maxLength={180} defaultValue={value.spot} placeholder="e.g. Warehouse, rack A"/></label>
      {!locationOnly&&<label>Notes<textarea rows={2} name="notes" maxLength={490} defaultValue={value.notes}/></label>}
      <button className="sw-primary">{locationOnly?"Use this location":"Apply changes"}</button>
    </form>
  </dialog>
}
