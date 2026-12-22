"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

type Recognizer = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (event: { results: SpeechRecognitionResultList }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
  abort(): void;
};
type Recognition = new () => Recognizer;

function recognizer() {
  const browser = window as Window & { SpeechRecognition?: Recognition; webkitSpeechRecognition?: Recognition };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

// Capability checks run after hydration, without asking for microphone access.
const subscribe = () => () => {};
const unavailable = () => false;
const hasInput = () => !!recognizer();
const hasOutput = () => !!window.speechSynthesis && !!window.SpeechSynthesisUtterance;
const fallback = "Type or use keyboard dictation.";

export function useWalkVoice(onHeard: (text: string) => void) {
  const supported = useSyncExternalStore(subscribe, hasInput, unavailable);
  const canSpeak = useSyncExternalStore(subscribe, hasOutput, unavailable);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [message, setMessage] = useState("");
  const heard = useRef(onHeard);
  const silent = useRef(false);
  const active = useRef(true);
  const input = useRef<{ finish: () => void; abort: () => void } | null>(null);
  const output = useRef<{ utterance: SpeechSynthesisUtterance; timer: number } | null>(null);
  useEffect(() => { heard.current = onHeard; }, [onHeard]);

  const cancelSpeech = useCallback(() => {
    if (!output.current) return;
    window.clearTimeout(output.current.timer);
    output.current = null;
    setSpeaking(false);
    window.speechSynthesis.cancel();
  }, []);

  const stop = useCallback(() => {
    input.current?.abort();
    cancelSpeech();
    setMessage("");
  }, [cancelSpeech]);

  useEffect(() => {
    active.current = true;
    const onVisibility = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stop);
    return () => {
      active.current = false;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [stop]);

  const listen = useCallback(() => {
    if (!active.current || document.hidden) return;
    if (input.current) return input.current.finish();
    cancelSpeech();
    setMessage("");
    const Constructor = recognizer();
    if (!Constructor) return setMessage("Voice input unavailable. " + fallback);
    let rec: Recognizer;
    try { rec = new Constructor(); }
    catch { return setMessage("Voice input unavailable. " + fallback); }

    let timer: number;
    let finishing = false;
    // Detach this turn before aborting. Delayed events must never submit a
    // note for the next photo or start listening again after a reply.
    const clear = () => {
      if (input.current !== turn) return false;
      input.current = null;
      window.clearTimeout(timer);
      setListening(false);
      return true;
    };
    const abort = () => {
      if (clear()) {
        try { rec.abort(); } catch { /* Already stopped. */ }
      }
    };
    const fail = (reason: string) => {
      if (input.current !== turn) return;
      abort();
      setMessage(reason + " " + fallback);
    };
    const finish = () => {
      if (finishing || input.current !== turn) return;
      finishing = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fail("No transcript received."), 5000);
      // A second tap requests the final result. Cancel and page hide abort it.
      try { rec.stop(); } catch { fail("Voice input stopped."); }
    };
    const turn = { finish, abort };
    input.current = turn;
    rec.lang = "en-US";
    rec.continuous = false;
    rec.interimResults = false;
    rec.onresult = ({ results }) => {
      if (input.current !== turn) return;
      const text = Array.from(results).filter(r => r.isFinal).map(r => r[0]?.transcript).join(" ").trim();
      if (!text) return;
      abort();
      if (active.current && !document.hidden) heard.current(text);
    };
    rec.onerror = ({ error }) => {
      if (error === "not-allowed" || error === "service-not-allowed") fail("Microphone or speech access denied.");
      else if (error === "no-speech") fail("I didn’t hear anything.");
      else fail("Voice input unavailable.");
    };
    rec.onend = () => fail("No speech recognized.");
    setListening(true);
    timer = window.setTimeout(finish, 30000);
    try { rec.start(); } catch { fail("Couldn’t start voice input."); }
  }, [cancelSpeech]);

  const speak = useCallback((text: string) => {
    // User speech takes precedence over an answer arriving asynchronously.
    if (!active.current || document.hidden || input.current || silent.current || !text.trim() || !hasOutput()) return;
    cancelSpeech();
    const failed = "Audio unavailable. Read the reply on screen.";
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      const done = (error: boolean) => {
        if (output.current?.utterance !== utterance) return;
        window.clearTimeout(output.current.timer);
        output.current = null;
        setSpeaking(false);
        if (error) setMessage(failed);
      };
      utterance.onend = () => done(false);
      utterance.onerror = () => done(true);
      // Some mobile browsers silently block playback without firing onerror.
      const timer = window.setTimeout(() => {
        if (output.current?.utterance !== utterance) return;
        cancelSpeech();
        setMessage(failed);
      }, 30000);
      output.current = { utterance, timer };
      setSpeaking(true);
      window.speechSynthesis.speak(utterance);
    } catch {
      cancelSpeech();
      setMessage(failed);
    }
  }, [cancelSpeech]);

  const toggleMute = useCallback(() => {
    silent.current = !silent.current;
    setMuted(silent.current);
    if (silent.current) cancelSpeech();
  }, [cancelSpeech]);

  return { supported, canSpeak, listening, speaking, message, listen, stop, speak, cancelSpeech, muted, toggleMute };
}
