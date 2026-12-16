"use client";

import { useState, type ComponentProps } from "react";
import { captureKind, stickerLines, vendorNamed } from "@/lib/capture";
import { PhotoStart, ReadResult, type Read } from "./capture-form";
import { TaskForm } from "./task-form";

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const sayDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** How often it repeats, worked out from the two dates on the sticker; yearly when they don't say. */
function interval(last: string, due: string): { intervalValue: number; intervalUnit: "month" | "year" } {
  if (last && due) {
    const [ly, lm] = last.split("-").map(Number);
    const [dy, dm] = due.split("-").map(Number);
    const months = (dy - ly) * 12 + (dm - lm);
    if (months >= 1 && months <= 120) return months % 12 === 0 ? { intervalValue: months / 12, intervalUnit: "year" } : { intervalValue: months, intervalUnit: "month" };
  }
  return { intervalValue: 1, intervalUnit: "year" };
}

/**
 * Sets up a required inspection from a photo of its sticker or certificate:
 * the photo is read, and the recurring task form opens filled in to check.
 */
export function StickerTask({ ai, ...form }: { ai: boolean } & Omit<ComponentProps<typeof TaskForm>, "preset" | "photo">) {
  const kind = captureKind("inspection")!;
  const [read, setRead] = useState<Read | null>(null);
  const [typing, setTyping] = useState(false);
  if (!read && !typing) return <PhotoStart kind={kind} ai={ai} onRead={setRead} onSkip={() => setTyping(true)} />;
  const d = read?.details ?? {};
  const vendor = vendorNamed(d.issuedBy, form.vendors ?? []);
  const what = d.what && d.what !== "Other" ? d.what : "";
  // the equipment it was done on, when exactly one asset's name mentions it
  const matches = what ? form.assets.filter((a) => plain(a.name).includes(plain(what))) : [];
  const preset = {
    title: read?.title || (what ? `${what} inspection` : ""),
    compliance: true,
    leadDays: 30,
    ...interval(read?.lastDate ?? "", read?.dueDate ?? ""),
    ...(read?.dueDate && read.dueDate >= form.today ? { nextDueDate: read.dueDate } : {}),
    instructions: read ? stickerLines(d, read.lastDate, sayDate) : "",
    vendorId: vendor?.id ?? null,
  };
  return (
    <div className="space-y-4" data-sticker-task>
      {read && <ReadResult read={read} kind={kind} />}
      {read?.dueDate && read.dueDate < form.today && (
        <p role="status" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          This one says it expired on {sayDate(read.dueDate)}. Next due is set to today so it shows as due now.
        </p>
      )}
      {d.issuedBy && !vendor && (
        <p className="text-sm text-slate-600">
          Inspected by {d.issuedBy}. They aren&apos;t in your vendors yet, so no vendor is chosen.{" "}
          <a href={`/vendors/new?name=${encodeURIComponent(d.issuedBy)}${d.companyPhone ? `&phone=${encodeURIComponent(d.companyPhone)}` : ""}`} target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">
            Add them as a vendor
          </a>
        </p>
      )}
      <TaskForm key={read?.photo ?? "typed"} {...form} preset={preset} photo={read?.photo} presetAssetId={form.presetAssetId ?? (matches.length === 1 ? matches[0].id : undefined)} />
      {read && (
        <button type="button" onClick={() => setRead(null)} className="text-sm font-medium text-brand hover:underline">
          Retake photo
        </button>
      )}
    </div>
  );
}
