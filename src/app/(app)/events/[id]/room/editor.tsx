"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useEffect } from "react";
import { ActionForm, Submit } from "@/components/action-form";
import { Field, inputClass } from "@/components/ui";
import { Scope, type Option } from "../../scope";
import type { ActionState } from "@/lib/form";
import { dimensions, fit, kinds, make, materials, preset, type Piece, type Kind, type RoomLayout } from "@/lib/room-layout";
import { Drawing, SymbolShape } from "./drawing";
import "./room.css";

const tools = { round: "Round", long: "Long", chair: "Chair", stage: "Stage", service: "Serving", label: "Label" };
const button = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-teal-900 disabled:opacity-40";
export function Editor({ action, id, base, from, version, initial, files, templates, title, when, options }: {
  action: (state: ActionState, fd: FormData) => Promise<ActionState>; id: string; base: string; from: string; version: string;
  initial?: RoomLayout; files: { filename: string; storedName: string; source: string }[]; templates: { id: string; label: string }[];
  title: string; when: string; options: Option[]
}) {
  const router=useRouter();
  const [pieces, draw] = useState(initial?.pieces ?? []);
  const [past, history] = useState<Piece[][]>([]);
  const [future, redo] = useState<Piece[][]>([]);
  const [selected, select] = useState(-1);
  const [name, rename] = useState(initial?.name ?? title.slice(0, 90));
  const [floor, background] = useState(initial?.floor?.storedName ?? "");
  const [upload, load] = useState<{ file: File; url: string }>();
  const [zoom, magnify] = useState(1);
  const [snap, toggle] = useState(true);
  const [error, warn] = useState("");
  const drag = useRef<{ index: number; x: number; y: number; original: Piece[]; moved: boolean } | null>(null);
  const panel=useRef<HTMLDetailsElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const current = pieces[selected];
  const attachment = files.find(f => f.storedName === floor);
  const src = floor === "upload" ? upload?.url : attachment ? "/events/" + attachment.source + "/files/" + attachment.storedName : undefined;
  const pdf = floor === "upload" ? upload?.file.type === "application/pdf" || /\.pdf$/i.test(upload?.file.name ?? "") : floor.endsWith(".pdf");
  const counts = materials(pieces);
  const back = "/events/" + base;
  const dirty = !!from || !!past.length || name !== (initial?.name ?? title.slice(0, 90)) || floor !== (initial?.floor?.storedName ?? "");
  useEffect(() => () => { if (upload) URL.revokeObjectURL(upload.url) }, [upload]);
  useEffect(() => {
    if (!dirty) return;
    const leaving = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true };
    window.addEventListener("beforeunload", leaving);
    return () => window.removeEventListener("beforeunload", leaving);
  }, [dirty]);
  function remember(old: Piece[]) {
    history(h => [...h.slice(-39), old]); redo([]);
  }
  function change(next: Piece[], index = -1) {
    if (next.length > 400) { warn("Limit of 400 movable objects reached."); return }
    warn(""); remember(pieces); draw(next); select(index);
  }
  function adjust(data: Partial<Piece>) {
    change(pieces.map((p, i) => i === selected ? fit({ ...p, ...data }) : p), selected);
  }
  function add(p: Piece) {
    const [w, h] = dimensions[p.kind];
    const candidates: Piece[] = [];
    for (let y = h / 2 + 14; y < 640; y += h + 18)for (let x = w / 2 + 14; x < 960; x += w + 18)candidates.push(fit({ ...p, x, y }, snap));
    const free = candidates.find(c => !pieces.some(q => Math.abs(q.x - c.x) < (w * c.scale + dimensions[q.kind][0] * q.scale) / 2 && Math.abs(q.y - c.y) < (h * c.scale + dimensions[q.kind][1] * q.scale) / 2));
    const next = free ?? fit({ ...p, x: p.x + 35, y: p.y + 35 });
    change([...pieces, next], pieces.length);
    if(panel.current)panel.current.open=false;
    if (zoom > 1 && holder.current) {
      const el = holder.current;
      el.scrollTo({ left: next.x * el.scrollWidth / 960 - el.clientWidth / 2, top: next.y * el.scrollHeight / 640 - el.clientHeight / 2 });
    }
  }
  function replace(type: "rows" | "banquet" | "empty") {
    if (pieces.length && !confirm("Replace the furniture in this draft? You can undo this.")) return;
    change(type === "empty" ? [] : preset(type));
    if(type!=="empty"&&panel.current)panel.current.open=false;
  }
  return <div className="room-studio mx-auto max-w-6xl space-y-4">
    <div className="no-print flex items-center justify-between gap-2">
      <Link className="st-link" href={back} onClick={e => { if (dirty && !confirm("Discard unsaved layout changes?")) e.preventDefault() }}>‹ Event</Link>
      <button type="button" className={button} onClick={() => window.print()}>Print / PDF</button>
    </div>
    <header className="st-group-header"><h1>{title}</h1><p className="mt-1 text-sm">{when} · Room layout</p></header>
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0 space-y-3">
        <details ref={panel} className="no-print rounded-xl border border-slate-200 bg-white p-3" open={!initial}>
          <summary className="cursor-pointer font-semibold text-teal-900">Starting layout & floor plan</summary>
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => replace("banquet")}>Banquet · 96 seats</button>
              <button type="button" className={button} onClick={() => replace("rows")}>Rows · 84 seats</button>
              <button type="button" className={button} onClick={() => replace("empty")}>Clear</button>
            </div>
            {!!templates.length && <Field label="Reuse a saved layout"><select className={inputClass} value={from} onChange={e => {
              if (e.target.value && (!dirty || confirm("Open this layout and discard the current draft?"))) {
                const href = back + "/room?from=" + e.target.value;
                router.push(href);
              }
            }}><option value="">Choose an event layout</option>{templates.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field>}
            <Field label="Floor plan"><select className={inputClass} value={floor} onChange={e => background(e.target.value)}>
              <option value="">Blank grid</option>
              {files.map(f => <option key={f.storedName} value={f.storedName}>{f.filename}</option>)}
              {upload && <option value="upload">{upload.file.name}</option>}
            </select></Field>
            <label className="block text-sm text-slate-600">Image or PDF up to 15 MB · only page one is shown
              <input type="file" aria-label="Upload floor plan" accept="application/pdf,image/jpeg,image/png,image/webp" className={inputClass + " mt-1"} onChange={e => {
                const f = e.target.files?.[0]; if (!f) return;
                if (f.size > 15 * 1024 * 1024) { warn("Choose a file up to 15 MB."); e.target.value = ""; return }
                warn(""); load({ file: f, url: URL.createObjectURL(f) }); background("upload");
              }} />
            </label>
          </div>
        </details>
        <div className="no-print grid grid-cols-6 gap-1">
          {kinds.map(k => <button key={k} type="button" draggable onDragStart={e=>e.dataTransfer.setData("application/x-room-piece",k)} aria-label={"Add " + tools[k]} className="min-w-0 rounded-lg border border-slate-200 bg-white py-2 text-[11px] font-semibold text-slate-700 hover:bg-teal-50 sm:text-sm" onClick={() => add(make(k, 480, 320))}>
            <Swatch kind={k} />{tools[k]}
          </button>)}
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={!past.length} onClick={() => { redo([pieces, ...future]); draw(past.at(-1)!); history(past.slice(0, -1)); select(-1) }}>Undo</button>
          <button type="button" className={button} disabled={!future.length} onClick={() => { history([...past, pieces]); draw(future[0]); redo(future.slice(1)); select(-1) }}>Redo</button>
          <label className="text-xs"><input type="checkbox" checked={snap} onChange={() => toggle(!snap)} /> Snap</label>
          <button type="button" className={button + " ml-auto"} onClick={() => magnify(zoom === 3 ? 1 : zoom + 1)}>Zoom {zoom}×</button>
        </div>
        <div ref={holder} className="room-window max-h-[70vh] overflow-auto"
          onDragOver={e=>{if(e.dataTransfer.types.includes("application/x-room-piece"))e.preventDefault()}}
          onDrop={e=>{
            e.preventDefault();
            const kind=kinds.find(k=>k===e.dataTransfer.getData("application/x-room-piece"));
            const matrix=holder.current?.querySelector("svg")?.getScreenCTM();
            if(!kind||!matrix)return;
            const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
            change([...pieces,fit(make(kind,point.x,point.y),snap)],pieces.length);
          }}>
          <div style={{ width: zoom * 100 + "%" }}>
            <Drawing pieces={pieces} selected={selected} src={src} pdf={pdf} select={select}
              start={(index, x, y) => { select(index); drag.current = { index, x, y, original: pieces, moved: false } }}
              move={(x, y) => {
                const d = drag.current; if (!d) return;
                const p = d.original[d.index];
                if (!d.moved && Math.hypot(x - d.x, y - d.y) < 3) return;
                d.moved = true;
                draw(d.original.map((q, i) => i === d.index ? fit({ ...p, x: p.x + x - d.x, y: p.y + y - d.y }, snap) : q));
              }}
              finish={cancel => {
                const d = drag.current;
                if (d?.moved) { if (cancel) draw(d.original); else remember(d.original) }
                drag.current = null;
              }} />
          </div>
        </div>
        <p className="text-xs text-slate-500"><span className="no-print">Tap or drag a tool to add it. Select a piece to edit it. </span>Diagram is illustrative and not to scale.</p>
        {error && <p role="alert" className="text-red-800">{error}</p>}
        {current && <div className="no-print space-y-3 rounded-xl border border-teal-200 bg-white p-3">
          <div className="flex items-center justify-between"><b>{tools[current.kind]}</b><button type="button" className="st-link" onClick={() => select(-1)}>Done editing</button></div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={() => adjust({ angle: (current.angle + 45) % 360 })}>Rotate</button>
            <button type="button" className={button} onClick={() => add(current)}>Duplicate</button>
            <button type="button" className={button + " text-red-700"} onClick={() => change(pieces.filter((_, i) => i !== selected))}>Remove</button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {current.kind !== "chair" && <Field label="Label"><input aria-label="Object label" className={inputClass} value={current.text} maxLength={30} onChange={e => adjust({ text: e.target.value })} /></Field>}
            {(current.kind === "round" || current.kind === "long") && <Field label="Attached chairs"><select className={inputClass} value={current.seats} onChange={e => adjust({ seats: Number(e.target.value) })}>{Array.from({ length: 13 }, (_, n) => <option key={n}>{n}</option>)}</select></Field>}
            <label className="text-sm">Size · {Math.round(current.scale * 100)}%<input className="block w-full" type="range" min=".5" max="2" step=".1" value={current.scale} onChange={e => adjust({ scale: Number(e.target.value) })} /></label>
          </div>
        </div>}
      </div>
      <div className="space-y-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-semibold">{name || "Equipment"}</h2>
          {!counts.length && <p className="mt-2 text-sm text-slate-600">Add furniture for a live count.</p>}
          {counts.map(r => <p key={r.kind} className="mt-2 flex justify-between gap-2 border-t border-slate-100 pt-2 text-sm"><span>{r.name}</span><b>{r.quantity}</b></p>)}
        </div>
        <ActionForm className="no-print space-y-3" action={async (state, fd) => {
          if (floor === "upload" && upload) fd.set("file", upload.file);
          return action(state, fd);
        }}>
          <Field label="Layout name"><input required maxLength={90} value={name} className={inputClass} onChange={e => rename(e.target.value)} /></Field>
          <input type="hidden" name="drawing" value={JSON.stringify({ name, pieces })} />
          <input type="hidden" name="floor" value={floor} />
          <input type="hidden" name="version" value={version} />
          <input type="hidden" name="from" value={from} />
          <Scope id={id} options={options} hint="Other dates with saved layouts stay unchanged. Each copy can be edited separately." />
          <p className="text-xs text-slate-600">Saved layouts are reusable. Review equipment reservations separately on the event.</p>
          <Submit className="w-full" confirm={version ? "Replace this date’s saved layout?" : undefined}>Save layout</Submit>
        </ActionForm>
      </div>
    </div>
  </div>
}
function Swatch({ kind }: { kind: Kind }) {
  const [w, h] = dimensions[kind];
  return <svg className="mx-auto mb-1 h-7 w-9" viewBox={[-w / 2 - 4, -h / 2 - 4, w + 8, h + 8].join(" ")} aria-hidden="true"><SymbolShape piece={make(kind, 0, 0)} /></svg>
}
