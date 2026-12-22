"use client";
import { useEffect, useRef, useState } from "react";
import { dimensions, names, type Piece } from "@/lib/room-layout";

function Chair({ x = 0, y = 0, angle = 0 }: { x?: number; y?: number; angle?: number }) {
  return <g transform={`translate(${x} ${y}) rotate(${angle})`}>
    <rect x="-11" y="-10" width="22" height="21" rx="5" stroke="#315468" strokeWidth="2" fill="#d9e6ef" />
    <rect x="-12" y="-14" width="24" height="6" rx="3" fill="#315468" />
  </g>;
}

export function SymbolShape({ piece: p }: { piece: Piece }) {
  const [w, h] = dimensions[p.kind];
  const caption = (s: string, color: string, size = 17) => <text y={5} fontFamily="Arial,sans-serif" fontSize={Math.min(size, (w - 14) / (Math.max(s.length, 1) * .62))} fontWeight="bold" textAnchor="middle" fill={color}>{s}</text>;
  if (p.kind === "chair") return <Chair />;
  if (p.kind === "round" || p.kind === "long") {
    const circle = p.kind === "round";
    return <>
      {Array.from({ length: p.seats }, (_, i) => {
        if (circle) return <g key={i} transform={"rotate(" + 360 * i / p.seats + ")"}><Chair y={-48} /></g>;
        const top = Math.ceil(p.seats / 2), n = i < top ? top : p.seats - top;
        return <Chair key={i} x={((i < top ? i : i - top) - (n - 1) / 2) * Math.min(37, 144 / n)} y={i < top ? -38 : 38} angle={i < top ? 0 : 180} />;
      })}
      {circle ? <circle r="35" stroke="#146959" strokeWidth="3" fill="#b8ead9" /> : <rect x="-75" y="-23" rx="6" width="150" height="46" fill="#b8ead9" stroke="#146959" strokeWidth="3" />}
      {caption(p.text || (p.seats ? String(p.seats) : ""), "#10483f", circle && p.text ? Math.min(16, 90 / p.text.length) : 18)}
    </>;
  }
  const stage = p.kind === "stage", label = p.kind === "label";
  return <>
    <rect x={-w / 2 + 2} y={-h / 2 + 2} width={w - 4} height={h - 4} rx={7} fill={label ? "#fff" : stage ? "#24455a" : "#ffe2a8"} stroke={stage ? "#173248" : label ? "#475569" : "#a96916"} strokeWidth="2" />
    {stage && <path d="M -84 25 H 84" stroke="#76c3c2" strokeWidth="3" />}
    {caption(p.text || (stage ? "STAGE" : label ? "Label" : "SERVING"), stage ? "white" : "#43351e")}
  </>;
}

function Background({ src, pdf }: { src: string; pdf: boolean }) {
  const [image, set] = useState("");
  const [bad, failed] = useState(false);
  useEffect(() => {
    let stopped = false;
    if (!pdf) return;
    (async () => {
      const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
      lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      const res = await fetch(src);
      if (!res.ok) throw Error();
      const doc = await lib.getDocument({ data: await res.arrayBuffer(), isEvalSupported: false }).promise;
      try {
        const page = await doc.getPage(1), base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(1920 / base.width, 1600 / base.height) });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width; canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
        if (!stopped) set(canvas.toDataURL());
      } finally { await doc.destroy() }
    })().catch(() => { if (!stopped) failed(true) });
    return () => { stopped = true };
  }, [src, pdf]);
  return bad || pdf && !image ? <text x="20" y="35" fill="#7c4513" fontSize="21">{bad ? "Could not open floor plan" : "Opening floor plan…"}</text> :
    <image href={pdf ? image : src} width={960} height={640} opacity={.68} preserveAspectRatio="xMidYMid meet" onError={() => failed(true)} />;
}

export function Drawing({ pieces, src, pdf = false, selected = -1, start, move, finish, select, grid = true }: {
  pieces: Piece[]; src?: string; pdf?: boolean; selected?: number; grid?: boolean;
  start?: (i: number, x: number, y: number) => void; move?: (x: number, y: number) => void; finish?: (cancel: boolean) => void; select?: (i: number) => void
}) {
  const ref = useRef<SVGSVGElement>(null);
  function point(e: React.PointerEvent<SVGSVGElement>) {
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(ref.current!.getScreenCTM()!.inverse());
  }
  return <svg ref={ref} role="img" aria-label="Room setup diagram" viewBox="0 0 960 640" className="block w-full select-none rounded-xl border border-slate-300 bg-white"
    onPointerDown={e => {
      if (!start || !e.isPrimary || e.button !== 0) return;
      const node = (e.target as Element).closest("[data-piece]");
      if (!node) { select?.(-1); return }
      e.preventDefault();
      ref.current!.setPointerCapture(e.pointerId);
      const p = point(e); start(Number(node.getAttribute("data-piece")), p.x, p.y)
    }}
    onPointerMove={e => { if (move && ref.current?.hasPointerCapture(e.pointerId)) { const p = point(e); move(p.x, p.y) } }}
    onPointerUp={e => { if (e.isPrimary) finish?.(false) }} onPointerCancel={e => { if (e.isPrimary) finish?.(true) }}>
    <defs><pattern id="room-grid" width={40} height={40} patternUnits="userSpaceOnUse"><path d="M40 0H0V40" stroke="#cbd9dc" strokeWidth="1.4" fill="none" /></pattern></defs>
    <rect width="960" height="640" fill="#fbfdfd" />
    {src && <Background key={src} src={src} pdf={pdf} />}
    {grid && <rect width={960} height={640} fill="url(#room-grid)" opacity={src ? 0.45 : 1} />}
    {pieces.map((p, i) => {
      const [w, h] = dimensions[p.kind];
      return <g key={i} data-piece={i} transform={`translate(${p.x} ${p.y}) rotate(${p.angle}) scale(${p.scale})`} style={start ? { touchAction: "none", cursor: "grab" } : undefined}>
        <title>{p.text || names[p.kind]}</title>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="transparent" />
        <SymbolShape piece={p} />
        {selected === i && <rect className="no-print" x={-w / 2 - 5} y={-h / 2 - 5} width={w + 10} height={h + 10} rx="9" fill="none" stroke="#1378de" strokeWidth="3" strokeDasharray="8 4" />}
      </g>
    })}
  </svg>
}
