"use server";

import { requireTab } from "@/lib/auth";
import { rateLimited } from "@/lib/form";
import { aiConfigured, plateNotes, readNameplate } from "@/lib/nameplate";
import { readPhoto, savePhotos } from "@/lib/uploads";

export type ScanResult =
  | { error: string }
  | {
      photo: string;
      /** set when the details could not be filled in automatically */
      message: string | null;
      fields: {
        name: string;
        category: string;
        manufacturer: string;
        model: string;
        serialNumber: string;
        installDate: string;
        notes: string;
      } | null;
      unsure: string[];
    };

/** Keeps the nameplate photo and, when AI is set up, reads the details off it. */
export async function readPlate(fd: FormData): Promise<ScanResult> {
  const { org } = await requireTab("assets");
  if (await rateLimited("scan", 120, 60 * 60 * 1000)) return { error: "That's a lot of scans in one hour. Try again shortly." };
  let saved: string[];
  try {
    saved = await savePhotos(org.id, [fd.get("photo")].filter((f) => f !== null), 1);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!saved.length) return { error: "Take a photo of the nameplate first." };
  const photo = saved[0];
  if (!aiConfigured()) return { photo, fields: null, unsure: [], message: "Automatic reading isn't set up yet, so type the details in from the photo." };
  const file = await readPhoto(org.id, photo);
  if (!file) return { error: "The photo didn't save. Try again." };
  const result = await readNameplate(file.data, file.mime as "image/jpeg" | "image/png" | "image/webp");
  if (!result.ok) return { photo, fields: null, unsure: [], message: result.reason };
  const r = result.reading;
  if (!r.readable) return { photo, fields: null, unsure: [], message: "No nameplate could be read in that photo. Retake it closer and straight on, or type the details in." };
  return {
    photo,
    message: null,
    unsure: r.unsure.slice(0, 8),
    fields: {
      name: [r.manufacturer, r.equipment].filter(Boolean).join(" ").slice(0, 200),
      category: r.category ?? "Other",
      manufacturer: r.manufacturer ?? "",
      model: r.model ?? "",
      serialNumber: r.serialNumber ?? "",
      // the build year stands in for the install date until someone knows better
      installDate: r.manufactureYear && r.manufactureYear > 1950 && r.manufactureYear <= new Date().getFullYear() ? `${r.manufactureYear}-01-01` : "",
      notes: plateNotes(r),
    },
  };
}
