"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Pictures, invoices and reports open over the page with a Back button, instead
// of taking the whole screen. On a phone with the app on the home screen there
// is no browser bar, so a file that takes the screen leaves no way back.

const FILE = /^\/(files|docs)\/|^\/(v|t|visit|c)\/[^/]+\/(photo|map)\/|^\/client\/photo\//;

const standalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const phone = () => standalone() || window.matchMedia("(pointer: coarse)").matches;

type Shown = { kind: "loading" } | { kind: "image"; src: string } | { kind: "pdf"; data: ArrayBuffer; src: string } | { kind: "frame"; src: string } | { kind: "other" } | { kind: "error" };

function Pdf({ data, onFail }: { data: ArrayBuffer; onFail: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<number | null>(null);
  useEffect(() => {
    let gone = false;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const doc = await pdfjs.getDocument({ data: data.slice(0) }).promise;
        if (gone) return;
        setPages(doc.numPages);
        const wide = Math.min(box.current?.clientWidth ?? 800, 1400);
        const sharp = Math.min(window.devicePixelRatio || 1, 2);
        for (let n = 1; n <= Math.min(doc.numPages, 60); n++) {
          const page = await doc.getPage(n);
          if (gone) return;
          const base = page.getViewport({ scale: 1 });
          const view = page.getViewport({ scale: (wide / base.width) * sharp });
          const canvas = document.createElement("canvas");
          canvas.width = view.width;
          canvas.height = view.height;
          canvas.className = "mx-auto mb-2 block h-auto w-full max-w-[1400px] bg-white shadow";
          canvas.dataset.pdfPage = String(n);
          await page.render({ canvasContext: canvas.getContext("2d")!, viewport: view }).promise;
          if (gone) return;
          box.current?.appendChild(canvas);
        }
      } catch (e) {
        console.error("Could not draw the PDF", e);
        if (!gone) onFail();
      }
    })();
    return () => {
      gone = true;
    };
  }, [data, onFail]);
  return (
    <div ref={box} className="w-full">
      {pages === null && <p className="py-10 text-center text-sm text-slate-300">Opening…</p>}
    </div>
  );
}

export function FileViewer() {
  const [url, setUrl] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown>({ kind: "loading" });
  const made = useRef<string | null>(null);

  const close = useCallback(() => {
    // the open viewer is one step in the history, so Back (button, swipe or the phone's own) closes it
    if (window.history.state?.fileViewer) window.history.back();
    else setUrl(null);
  }, []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.hasAttribute("download") || a.closest("[data-file-viewer]")) return;
      let to: URL;
      try {
        to = new URL(a.href, window.location.href);
      } catch {
        return;
      }
      if (to.origin !== window.location.origin || !phone()) return;
      if (FILE.test(to.pathname)) {
        e.preventDefault();
        window.history.pushState({ fileViewer: true }, "");
        setShown({ kind: "loading" });
        setUrl(to.pathname + to.search);
      } else if (a.target === "_blank" && standalone()) {
        // a new window has no way back in the home-screen app: stay in this one, where Back works
        e.preventDefault();
        window.location.assign(to.href);
      }
    };
    const onPop = () => setUrl(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && window.history.state?.fileViewer && window.history.back();
    document.addEventListener("click", onClick);
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (!url) return;
    let gone = false;
    document.body.style.overflow = "hidden";
    (async () => {
      try {
        const res = await fetch(url, { credentials: "same-origin" });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        if (gone) return;
        const src = URL.createObjectURL(blob);
        made.current = src;
        if (blob.type.startsWith("image/")) setShown({ kind: "image", src });
        else if (blob.type === "application/pdf") setShown({ kind: "pdf", data: await blob.arrayBuffer(), src });
        else setShown({ kind: "other" });
      } catch {
        if (!gone) setShown({ kind: "error" });
      }
    })();
    return () => {
      gone = true;
      document.body.style.overflow = "";
      if (made.current) URL.revokeObjectURL(made.current);
      made.current = null;
    };
  }, [url]);

  const pdfFailed = useCallback(() => setShown((s) => (s.kind === "pdf" ? { kind: "frame", src: s.src } : s)), []);

  if (!url) return null;
  return (
    <div data-file-viewer role="dialog" aria-modal="true" aria-label="File" className="fixed inset-0 z-[100] flex flex-col bg-slate-900 print:hidden">
      <div className="flex shrink-0 items-center justify-between gap-3 bg-slate-950 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-white">
        <button type="button" data-viewer-back onClick={close} className="flex items-center gap-1 rounded-lg px-3 py-2.5 text-base font-semibold hover:bg-white/10">
          <span aria-hidden>‹</span> Back
        </button>
        <a href={url} download className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/10">
          Download
        </a>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2">
        {shown.kind === "loading" && <p className="py-10 text-center text-sm text-slate-300">Opening…</p>}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {shown.kind === "image" && <img src={shown.src} alt="" data-viewer-image className="mx-auto block h-auto max-w-full" />}
        {shown.kind === "pdf" && <Pdf data={shown.data} onFail={pdfFailed} />}
        {shown.kind === "frame" && <iframe src={shown.src} title="File" className="h-full w-full bg-white" />}
        {shown.kind === "other" && <p className="py-10 text-center text-sm text-slate-200">This kind of file can&apos;t be shown here. Use Download above.</p>}
        {shown.kind === "error" && <p className="py-10 text-center text-sm text-slate-200">That file couldn&apos;t be opened. Go back and try again.</p>}
      </div>
    </div>
  );
}
