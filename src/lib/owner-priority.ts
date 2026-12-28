import { daysBetween } from "./dates";
import { due, finalStage, type Lead } from "./owner-model";

// Rank outreach tasks only. A score neither predicts a sale nor authorizes contact.
const signal: Record<Lead["kind"], [number, string]> = {
  Bid: [30, "Bid notice"],
  Subcontract: [20, "Subcontract opportunity"],
  Referral: [18, "Referral"],
  "Vendor intake": [13, "Vendor registration"],
  Project: [10, "Project signal"],
  Prospect: [8, "Unconfirmed prospect"],
  Permit: [3, "Permit only"],
};
const fit: Record<NonNullable<Lead["segment"]>, number> = {
  "Property management": 20,
  Apartments: 20,
  Venue: 18,
  "Retail center": 17,
  Fitness: 15,
  Office: 14,
  Education: 14,
  Clinic: 14,
  "": 0,
};

export function priority(l: Lead, today: string): { score: number; reasons: string[] } {
  if (l.blocked) return { score: 0, reasons: ["Do not contact"] };
  if (finalStage(l.stage)) return { score: 0, reasons: [l.stage] };

  const reasons: string[] = [];
  let score = 0;
  function add(points: number, reason: string) {
    score += points;
    reasons.push((points > 0 ? "+" : "") + points + " " + reason);
  }

  // Up to 30 for evidence of demand, 20 for the fit with repeat service.
  add(...signal[l.kind]);
  if (l.segment) add(fit[l.segment], l.segment);
  else if (/\b(recurring|janitorial|turns|turnovers|weekly|monthly)\b/i.test(l.service)) add(15, "Repeat service fit");
  else if (/\b(cleaning|floor care|landscaping|mowing)\b/i.test(l.service)) add(10, "Core service");

  // Up to 20 for the contact route. A permit's business lookup is not a contact.
  if (l.phone && l.email) add(15, "Phone and email");
  else if (l.phone) add(12, "Phone");
  else if (l.email) add(10, "Email");
  else if (l.portal && l.kind !== "Permit") add(5, "Web link");
  if ((l.phone || l.email) && l.person?.trim()) add(5, "Named contact");

  // Distinguish recent source research from actual contact verification.
  if (l.sources.length) {
    const checked = daysBetween(l.checked, today);
    if (checked >= 0 && checked <= 30) add(5, "Recent source");
  }
  const contactSource = l.researched ? l.researched.source : l.sources.length > 0;
  if (contactSource && (l.phone || l.email) && l.verifiedOn) {
    const age = daysBetween(l.verifiedOn, today);
    if (age >= 0 && age <= 30) add(10, "Contact checked within 30 days");
    else if (age > 30 && age <= 90) add(5, "Contact checked within 90 days");
  }

  // One timing adjustment. A submitted quote can still need follow-up after a bid closes.
  const deadline = l.deadline ? daysBetween(today, l.deadline) : Infinity;
  const target = l.target ? daysBetween(today, l.target) : Infinity;
  if (deadline < 0 && l.stage !== "Quoted") add(-Math.max(0, score - 5), "Deadline passed");
  else if (due(l, today)) add(15, "Follow-up due");
  else if (l.next && l.next > today) add(-Math.min(15, score - 1), "Follow-up scheduled later");
  else if (deadline >= 0 && deadline <= 7) add(15, "Deadline within 7 days");
  else if (deadline > 7 && deadline <= 30) add(8, "Deadline within 30 days");
  else if (l.phone && l.stage === "New" && l.callOn === today) add(8, "On today’s call list");
  else if (target >= 0 && target <= 30) add(6, "Estimated finish within 30 days");
  else if (target < 0 && l.stage === "New") add(-Math.min(8, score - 1), "Recheck estimated finish");
  return { score, reasons };
}
