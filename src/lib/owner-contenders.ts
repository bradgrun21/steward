import { assess, callStatus, facts } from "./owner-fit";
import { leadNumbers, type Lead } from "./owner-model";

export type WebsiteGroup = "Ranked" | "Verify first" | "Other vendors";
export type WebsiteEntry = {
  lead: Lead;
  group: WebsiteGroup;
  score: number;
  label: string;
};

export function websiteVendors(leads: Lead[], today: string, fit: (l: Lead) => ReturnType<typeof assess> = assess) {
  const blocked = new Set(leads.filter(l => l.blocked).flatMap(leadNumbers));
  const entries: WebsiteEntry[] = [];
  for (const lead of leads) {
    if (lead.review || callStatus(lead, today, leadNumbers(lead).some(n => blocked.has(n)))) continue;
    const result = fit(lead);
    if (!result.clientTypes.includes("Vendor back office")) continue;
    const status = facts(lead).web;
    const verify = result.verifyWebsite || status === "Unchecked";
    const group = verify ? "Verify first" : result.clientTypes.includes("Website package") ? "Ranked" : "Other vendors";
    const label = verify ? "Check website" : status === "Social only" ? "Social link listed" : status !== "Website" ? status :
      group === "Ranked" ? "Search visibility" : "Existing site";
    entries.push({ lead, group, label, score: result.scores["Website & leads"].score });
  }
  return entries.sort((a, b) => b.score - a.score || a.lead.name.localeCompare(b.lead.name, "en-US") ||
    a.lead.id.localeCompare(b.lead.id, "en-US"));
}

export function websiteQuestion({ lead, label, group }: WebsiteEntry) {
  if (group === "Verify first") return "Which website or profile should I use to request a quote from you?";
  if (group === "Other vendors") return "Is your current website getting you the kinds of jobs you want?";
  if (label === "Search visibility") return "Are people finding you on Google for " +
    (lead.rank?.keyword || lead.service) + " in " + lead.cities[0] + ", or mostly searching your business name?";
  const service = [lead.service, lead.name].join(" ");
  if (/locksmith|lock & key|safe & lock/i.test(service))
    return "For a scheduled rekey or spare key quote, where can a customer send details while you’re on a call?";
  if (/hvac|air condition|refrigeration|ac repair/i.test(service))
    return "Could a customer choose repair or replacement and send their ZIP code and equipment photo before you call back?";
  if (/paint|remodel/i.test(service)) return "Can a customer send project photos, measurements and a target date before you drive out to quote?";
  if (/yard|lawn|landscap/i.test(service)) return "Where can a property manager send the address, photos and mowing schedule for a recurring quote?";
  if (/electric/i.test(service)) return "Which link should a business use to request a lighting or electrical estimate?";
  if (/junk removal/i.test(service)) return "Can customers send a photo of the load, pickup address and preferred date in one step?";
  if (/pressure wash/i.test(service)) return "How does someone go from seeing a before-and-after photo to getting a storefront quote?";
  return "Where should a new customer go online to ask for an estimate?";
}
