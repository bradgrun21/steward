import { createHash } from "node:crypto";
import type { Organization, Vendor, WorkOrder } from "@/db/schema";
import { formatSchedule } from "./dates";
import { LEGAL } from "./legal";
import { FOOTER, senderName, templateText } from "./sms-templates";

/** Only safe preview strings cross into the editor. Links are added by the sender. */
export type ScheduledSms = { id: string; defaultBody: string; prefix: string; suffix: string; originalText?: string };

function occurrence(org: Organization, kind: "reminder" | "cleaning" | "brief", ...parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify([org.id, kind, ...parts])).digest("hex");
}

function phone(value: string | null) {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 10 ? "1" + digits : digits;
}

function brand(org: Organization) {
  return senderName(org, LEGAL.brand) + ":";
}

export function reminderText(org: Organization, wo: WorkOrder, vendor: Vendor): ScheduledSms {
  const id = occurrence(org, "reminder", wo.id, wo.scheduledFor, wo.dueDate, wo.reminderDays, vendor.id, phone(vendor.phone));
  const when = wo.scheduledFor ? `is scheduled for ${formatSchedule(wo.scheduledFor)}` : "is coming up";
  // Keep the job identifier outside editable text. Mark the template field so a
  // date or other number in custom wording cannot be mistaken for the job.
  const marker = "\u0000";
  const values = { number: marker, when };
  const withLink = templateText(org, "reminder", { ...values, link: "[link]" });
  const plain = templateText(org, "reminder", { ...values, link: null });
  // A one-sentence template may put the number and link together. In that case
  // the normal no-link formatter omits the entire sentence.
  const text = plain.includes(marker) ? plain : withLink.replace(/\s*:?\s*\[link\]/g, "").trim();
  const [opening, ...rest] = text.split(marker);
  const number = String(wo.number);
  const prefix = `${brand(org)} ${opening}${number}`;
  const defaultBody = rest.join(number).trim();
  const last = withLink.startsWith(plain + " ") ? withLink.slice(plain.length + 1) : "";
  const linkLine = last.includes("[link]") && !last.includes(marker) ? last : "Details: [link].";
  const originalText = `${brand(org)} ${(wo.vendorToken ? withLink : plain).replaceAll(marker, number)} ${FOOTER}`;
  return { id, prefix, defaultBody, originalText, suffix: wo.vendorToken ? `${linkLine} ${FOOTER}` : FOOTER };
}

export function cleaningText(org: Organization, day: string, vendor: Vendor, rooms: number): ScheduledSms {
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric",
  }).format(new Date(`${day}T12:00:00Z`));
  const summary = rooms ? `${rooms} room${rooms === 1 ? "" : "s"} to clean` : "no rooms to clean";
  return {
    id: occurrence(org, "cleaning", day, vendor.id, phone(vendor.phone)),
    prefix: brand(org),
    defaultBody: `Cleaning list for ${date}: ${summary}.`,
    suffix: `Map and list: [link] ${FOOTER}`,
  };
}

export function briefText(org: Organization, day: string): ScheduledSms {
  const phones = [...new Set((org.brief?.phones ?? []).map(phone))].sort();
  return {
    id: occurrence(org, "brief", day, phones, org.brief?.hour ?? 7),
    prefix: `${brand(org)} Morning brief.`,
    // Empty means the normal live summary is calculated at send time.
    // A custom message replaces that summary for this occurrence only.
    defaultBody: "",
    suffix: `[link] ${FOOTER}`,
  };
}

/** Use only for saved overrides. With no override keep the normal live sender. */
export function customSms(template: ScheduledSms, body: string, link: string | null): string {
  const url = link?.trim();
  const suffix = url ? template.suffix.replaceAll("[link]", () => url) : FOOTER;
  const message = body.replace(/\[link\]/gi, "").trim();
  return [template.prefix, message, suffix].filter(Boolean).join(" ");
}
