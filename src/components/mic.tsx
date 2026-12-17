"use client";

import { useRef, useState, useSyncExternalStore } from "react";

// A "speak it" button for a text box. Uses the dictation built into the phone
// or browser, so it only shows where the browser offers it. The words are
// added to whatever is already typed.

type Recognizer = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
};

const maker = (): (new () => Recognizer) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
const none = () => () => {};

function append(id: string, words: string) {
  const el = document.getElementById(id) as HTMLTextAreaElement | HTMLInputElement | null;
  if (!el || !words.trim()) return;
  const next = `${el.value}${el.value && !/\s$/.test(el.value) ? " " : ""}${words.trim()}`;
  // set it the way typing would, so a form that watches the box notices
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, next);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export function Mic({ targetId, className = "" }: { targetId: string; className?: string }) {
  const can = useSyncExternalStore(none, () => maker() !== null, () => false);
  const [on, setOn] = useState(false);
  const rec = useRef<Recognizer | null>(null);
  if (!can) return null;
  const toggle = () => {
    if (on) return rec.current?.stop();
    const Make = maker();
    if (!Make) return;
    const r = new Make();
    r.lang = navigator.language || "en-US";
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) append(targetId, e.results[i][0].transcript);
    };
    r.onend = () => setOn(false);
    r.onerror = () => setOn(false);
    rec.current = r;
    try {
      r.start();
      setOn(true);
    } catch {
      setOn(false);
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      data-mic={targetId}
      aria-pressed={on}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm font-medium ${on ? "border-red-300 bg-red-50 text-red-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"} ${className}`}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </svg>
      {on ? "Listening… tap to stop" : "Speak"}
    </button>
  );
}
