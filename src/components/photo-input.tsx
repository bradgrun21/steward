"use client";

import { useEffect, useRef, useState } from "react";

// Phone photos are often 5-12 MB. Shrink them in the browser before upload so
// reporting a problem works on a weak signal.
export async function shrink(file: File, maxSide = 1600): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export function PhotoInput({ name, multiple = true, label = "Add photos", onPreparingChange }: {
  name: string; multiple?: boolean; label?: string; onPreparingChange?: (busy: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [previews, setPreviews] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => previews.forEach(URL.revokeObjectURL), [previews]);

  async function onChange() {
    const input = ref.current;
    if (!input?.files?.length) {
      setPreviews([]);
      return;
    }
    setBusy(true);
    onPreparingChange?.(true);
    try {
      const dt = new DataTransfer();
      for (const f of Array.from(input.files).slice(0, 4)) dt.items.add(await shrink(f));
      if (ref.current !== input) return;
      input.files = dt.files;
      setPreviews(Array.from(dt.files, (f) => URL.createObjectURL(f)));
    } finally {
      if (ref.current === input) {
        setBusy(false);
        onPreparingChange?.(false);
      }
    }
  }

  return (
    <div>
      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-400 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-brand/40">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <path d="M4 8h3l1.5-2h7L17 8h3v11H4z" strokeLinejoin="round" />
          <circle cx="12" cy="13" r="3.2" />
        </svg>
        {busy ? "Preparing…" : previews.length ? "Change photos" : label}
        <input
          ref={ref}
          type="file"
          name={name}
          accept="image/jpeg,image/png,image/webp"
          multiple={multiple}
          disabled={busy && !!onPreparingChange}
          onChange={onChange}
          className="sr-only"
        />
      </label>
      {previews.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {previews.map((src) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={src} src={src} alt="Selected photo" className="h-20 w-20 rounded-lg border border-slate-200 object-cover" />
          ))}
        </div>
      )}
    </div>
  );
}
