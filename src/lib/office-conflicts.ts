import { createHash } from "node:crypto";
import type { Vendor } from "@/db/schema";
import { formatSchedule } from "./dates";
import { hoursIssue, hoursLabel, type HoursIssue, type OfficeHours } from "./office-hours";
import type { Visit } from "./office-visits";

type Contact = Pick<Vendor, "id" | "name" | "phone" | "email">;
export type OfficeConflict = Visit & {
  key: string; vendor: Contact; site: string; issue: HoursIssue;
};

export function checkVisit(orgId: string, settings: OfficeHours, visit: Visit, vendor: Contact,
  siteId: string, sites: Map<string, string>): OfficeConflict | null {
  let issue = hoursIssue(settings, siteId, visit.at);
  if (!siteId && sites.size) {
    // Never guess which campus to mention in a notice. If access depends on
    // the building, ask for a location or personal follow-up instead.
    for (const id of sites.keys()) {
      const local = hoursIssue(settings, id, visit.at);
      if (local?.reason !== issue?.reason ||
          (local && issue && hoursLabel(local.hours) !== hoursLabel(issue.hours))) {
        const candidate = local ?? issue;
        if (candidate) issue = { ...candidate, reason: "location" };
        break;
      }
    }
  }
  if (!issue) return null;
  const site = sites.get(siteId) ?? "";
  // Do not key on a work order, internal note or global schedule revision.
  // Unrelated edits and the creation of a PM order must preserve prior contact.
  const key = createHash("sha256").update(JSON.stringify([
    orgId, visit.occurrence, visit.at, vendor.id, vendor.email?.trim().toLowerCase(), siteId,
    issue.reason, hoursLabel(issue.hours),
  ])).digest("hex");
  return { ...visit, vendor, key, site, issue };
}

export function officeDraft(orgName: string, row: OfficeConflict) {
  const { site, at, scheduled, issue } = row;
  const where = site ? `${orgName} (${site})` : orgName;
  const when = formatSchedule(at);
  const hours = issue.hours === "closed"
    ? "Our office will be closed that day."
    : `Our office hours that day are ${hoursLabel(issue.hours)} local time.`;
  const request = issue.hours === "closed"
    ? "Please confirm you received this before making the trip and let us know which alternate date works for you."
    : "Please confirm an arrival time during those hours or suggest another day before making the trip.";
  return {
    subject: `Office hours for your visit to ${where} on ${formatSchedule(at.slice(0, 10))}`.slice(0, 200),
    text: `Hello,\n\n${scheduled ? "We have your visit scheduled" : "We’re expecting your regular visit"} at ${where} on ${when}. ${hours}\n\n${request}\n\nThank you,\n${orgName}`,
  };
}
