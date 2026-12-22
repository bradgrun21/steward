"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const maxBytes = 800_000;

// Draw a video frame just once. Every compression attempt uses the same still,
// even when the user has already moved on to the next shelf.
async function encode(source: HTMLVideoElement | HTMLImageElement, width: number, height: number) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1440 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error();
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.84, 0.75, 0.68]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob?.type === "image/jpeg" && blob.size > 0 && blob.size <= maxBytes) {
        return new File([blob], "supply.jpg", { type: "image/jpeg" });
      }
    }
  } catch {
    throw new Error("Couldn’t prepare the photo. Try a smaller JPEG.");
  } finally {
    canvas.width = canvas.height = 0;
  }
  throw new Error("The photo is too large. Move closer to the label or choose a smaller photo.");
}

async function prepare(file: File) {
  if (!file.size || file.type === "image/svg+xml" || (file.type && !file.type.startsWith("image/"))) {
    throw new Error("Choose a photo or take a new one.");
  }
  // Native image decoding handles phone orientation and supported HEIC files.
  // Re-encoding also drops the original file name and GPS metadata.
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Can’t read this photo. Try a JPEG or take a new photo."));
      image.src = url;
    });
    return await encode(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function useWalkCamera() {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef(0);
  const release = useRef<(() => void) | null>(null);
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState("");

  const disconnect = useCallback(() => {
    session.current++;
    release.current?.();
    release.current = null;
  }, []);

  const stop = useCallback(() => {
    disconnect();
    setActive(false);
    setStarting(false);
    setMessage("");
  }, [disconnect]);

  useEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", stop);
      disconnect();
    };
  }, [disconnect, stop]);

  const start = useCallback(async () => {
    stop();
    const preview = video.current;
    if (!preview || document.hidden || !navigator.mediaDevices?.getUserMedia) {
      setMessage("Live camera unavailable. Open Steward in Safari or Chrome, or choose a photo.");
      return;
    }
    const key = session.current;
    setStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1600 }, height: { ideal: 1200 } },
      });
      // A permission prompt can outlive this page or a cancelled start.
      if (session.current !== key) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const ended = () => {
        if (session.current !== key) return;
        stop();
        setMessage("Camera interrupted. Start it again or choose a photo.");
      };
      const timeout = window.setTimeout(ended, 10000);
      release.current = () => {
        window.clearTimeout(timeout);
        stream.getTracks().forEach(track => {
          track.removeEventListener("ended", ended);
          track.stop();
        });
        preview.srcObject = null;
      };
      if (document.hidden || video.current !== preview) return stop();
      stream.getVideoTracks().forEach(track => track.addEventListener("ended", ended));
      preview.muted = true;
      preview.playsInline = true;
      preview.srcObject = stream;
      await preview.play();
      if (session.current !== key) return;
      window.clearTimeout(timeout);
      setStarting(false);
      setActive(true);
    } catch (error) {
      if (session.current !== key) return;
      stop();
      setMessage(error instanceof Error && error.name === "NotAllowedError"
        ? "Allow camera access in your browser settings, or choose a photo."
        : "Couldn’t open the camera. Close other camera apps and retry, or choose a photo.");
    }
  }, [stop]);

  const snap = useCallback(async () => {
    const preview = video.current;
    if (!preview?.srcObject || !preview.videoWidth || !preview.videoHeight || preview.readyState < 2) {
      throw new Error("Camera isn’t ready. Wait until you see the shelf and try again.");
    }
    return encode(preview, preview.videoWidth, preview.videoHeight);
  }, []);

  return { video, active, starting, message, start, stop, snap, prepare };
}
