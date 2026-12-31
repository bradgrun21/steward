import { assess, batchPitch, facts } from "./owner-fit";
import { decisionFor, type Lead } from "./owner-model";

export const scripts = ["Contractor", "Facilities", "Website & leads", "Vendor intake"] as const;
export type Script = typeof scripts[number];

export function scriptFor(l: Lead): Script {
  if (["Subcontract", "Bid", "Vendor intake"].includes(l.kind)) return "Vendor intake";
  const f = facts(l);
  if (f.trade === "Trade" || f.trade === "Commercial trade") return "Contractor";
  return assess(l).angle === "Website & leads" ? "Website & leads" : "Facilities";
}

export function callScript(l: Lead, kind = scriptFor(l)): [string, string][] {
  const contact = l.researched ? l.person : l.person || decisionFor(l)?.person;
  const who = contact || (kind === "Contractor" ? "the owner" : kind === "Vendor intake"
    ? "the person handling vendor applications" : kind === "Website & leads"
    ? "the owner or office manager" : "the person who approves maintenance and cleaning");
  const intro = "Hey, this is Brad with Grun Solutions.";
  const start: [string, string][] = [
    ["Front desk", "Hi, this is Brad with Grun Solutions. Could I speak with " + who + "?"],
    ["If unavailable", "Who would be best to talk with about this? Could I get their name and the best time to call back?"],
  ];
  if (kind === "Contractor") return [
    start[0],
    ["If unavailable", "Could I get the owner’s name and the best time to call back? Or is there someone in operations or business development I could speak with?"],
    ["With the owner", intro + " I run a facilities management company here in the Valley, and I’m building my network of contractors. Are you currently accepting new clients and looking to take on more jobs?"],
    ["If yes", "What kind of commercial jobs do you like to take, and which cities do you cover? I’d love to hear more about your business. Could I take you to lunch on Friday?"],
    ["If lunch is difficult", "Would a 15-minute video call work better? Or could I send you a short video to watch when you have time?"],
    ["If fully booked", "I understand. Would it be helpful if I checked back another time, or would you prefer I leave it here?"],
    ["If they’re open to office help", "When you finish your last job, are you done for the day, or do you still have calls, estimates and invoices waiting for you?"],
    ["If that’s a problem", "We help contractors respond to missed calls, schedule work and follow up on estimates and payments. Which of those would give you the most time back?"],
  ];
  if (kind === "Vendor intake") return [
    ...start,
    ["If calls are permitted", intro + " I’m checking on " + l.service.toLowerCase() + " in " + l.cities[0] + ". What’s the approved way to submit our qualifications, and is there a deadline?"],
  ];
  const web = kind === "Website & leads";
  const pitch = kind === scriptFor(l) && batchPitch(l);
  const question = pitch
    ? pitch.replace(/^(?:hi|hey|hello)[^?]*?Grun Solutions[.,!]?\s*/i, "")
    : web ? "Where do you want new customers to go online to book or ask for a quote?"
    : l.kind === "Permit" ? "Are you open at this location yet? Who’s coordinating the opening clean and regular floor care?"
    : "When something breaks, who schedules the repair and makes sure the contractor finishes the job?";
  return [
    ...start,
    ["Opening", intro + " " + question],
    ["Next step", web ? "Could I send you a short video showing how we could make it easier for customers to reach you?"
      : "We can coordinate local contractors and follow up with photos when the work is done. Would you be open to a 15-minute walkthrough on Friday?"],
  ];
}
