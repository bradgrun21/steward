import { automaticVendorSends } from "@/lib/vendor-switch";
// The wording of automatic texts. Each organisation can put its own name in
// front and reword each message; anything left blank uses the wording here.
// Pure, so the edit screen can show a live preview.

export const FOOTER = "Reply STOP to opt out, HELP for help.";

export type TemplateKey = "dispatch" | "reminder" | "opened" | "openedWaiting" | "photos" | "added" | "hello" | "askName" | "gotName" | "addedAskName" | "openedAskPlace" | "gotNameAskPlace" | "gotPlace" | "done" | "technician";

export type Template = {
  key: TemplateKey;
  label: string;
  to: "Vendors" | "Technicians" | "Staff" | "Anyone who texts in" | "People not in your contacts";
  when: string;
  text: string;
  /** the blanks Steward fills in, with what each stands for and a sample */
  fields: { name: string; means: string; sample: string }[];
  /** blanks that must stay, because the text is no use without them */
  required: string[];
  /** ends with how to stop; replies to someone who just texted don't need it */
  footer: boolean;
};

const link = { name: "link", means: "the link to the job", sample: "https://steward.example/v/abc123" };
const number = { name: "number", means: "the work order number", sample: "42" };

export const TEMPLATES: Template[] = [
  {
    key: "dispatch",
    label: "New work order",
    to: "Vendors",
    when: "Sent when a work order goes to a vendor.",
    text: "There is a new work order for {place}. Details: {link}.",
    fields: [{ name: "place", means: "the building or room", sample: "Worship Center" }, link],
    required: ["link"],
    footer: true,
  },
  {
    key: "reminder",
    label: "Reminder",
    to: "Vendors",
    when: automaticVendorSends
      ? "Sent before a scheduled job, or when you press Send reminder."
      : "Sent only when you send a reminder from a work order or the Scheduled tab.",
    text: "Reminder, work order #{number} {when}. Details, and where to add the technician who needs them: {link}.",
    fields: [number, { name: "when", means: "when it is scheduled", sample: "is scheduled for Tue, Jan 5 at 9:00 AM" }, link],
    required: ["number"],
    footer: true,
  },
  {
    key: "technician",
    label: "Job details for the technician",
    to: "Technicians",
    when: "Sent when a vendor lists the person who will do the work.",
    text: "{vendor} listed you for work order #{number}. Where: {place}. When: {when}. Details: {link}. When the work is done, reply to this text with pictures.",
    fields: [
      { name: "vendor", means: "the vendor's company name", sample: "Valley Air" },
      number,
      { name: "place", means: "the building or room", sample: "Worship Center" },
      { name: "when", means: "when it is scheduled", sample: "Jan 5, 2027 at 9:00 AM" },
      link,
    ],
    required: ["number", "link"],
    footer: true,
  },
  {
    key: "opened",
    label: "Work order opened",
    to: "Staff",
    when: "The reply when a staff member texts in a problem.",
    text: "Work order #{number} opened: {title}. Send a photo and any other details now to add them.",
    fields: [number, { name: "title", means: "what they texted", sample: "Leak under the kitchen sink" }],
    required: ["number"],
    footer: false,
  },
  {
    key: "openedWaiting",
    label: "Work order opened, waiting for approval",
    to: "Staff",
    when: "The same reply when work orders need an admin's approval first.",
    text: "Work order #{number} opened: {title}. It is waiting for approval. Send a photo and any other details now to add them.",
    fields: [number, { name: "title", means: "what they texted", sample: "Leak under the kitchen sink" }],
    required: ["number"],
    footer: false,
  },
  {
    key: "done",
    label: "Work finished",
    to: "Anyone who texts in",
    when: "Sent to the person who reported a problem when you mark it done and leave the box ticked. Only goes to people who texted it in or asked for text updates.",
    text: "Work order #{number} is done: {title}. Thank you for letting us know.",
    fields: [number, { name: "title", means: "what they reported", sample: "Leak under the kitchen sink" }],
    required: ["number"],
    footer: true,
  },
  {
    key: "photos",
    label: "Photos added",
    to: "Staff",
    when: "The reply when someone sends photos right after texting in a problem.",
    text: "{photos} added to work order #{number}.",
    fields: [{ name: "photos", means: "\"Photo\" or \"3 photos\"", sample: "2 photos" }, number],
    required: ["number"],
    footer: false,
  },
  {
    key: "added",
    label: "Details added",
    to: "Anyone who texts in",
    when: "The reply when someone texts more details right after texting in a problem.",
    text: "Added to work order #{number}. For a different problem, start your text with NEW.",
    fields: [number],
    required: ["number"],
    footer: false,
  },
  {
    key: "hello",
    label: "Reply to a greeting",
    to: "Anyone who texts in",
    when: "The reply to \"Hi\" or \"Hello\". No work order is opened.",
    text: "Hi! To report a maintenance problem, text what is wrong and where, with a photo if you can.",
    fields: [],
    required: [],
    footer: false,
  },
  {
    key: "askName",
    label: "Work order opened, asking for a name",
    to: "People not in your contacts",
    when: "The reply when a number you don't have a name for texts in a problem.",
    text: "Work order #{number} opened: {title}. What is your first and last name?",
    fields: [number, { name: "title", means: "what they texted", sample: "Leak under the kitchen sink" }],
    required: ["number"],
    footer: true,
  },
  {
    key: "gotName",
    label: "Name saved",
    to: "People not in your contacts",
    when: "The reply once they give their name. They are saved as a contact.",
    text: "Thanks, {name}. Send a photo and any other details now and they will be added to work order #{number}.",
    fields: [{ name: "name", means: "their first name", sample: "Maria" }, number],
    required: ["number"],
    footer: false,
  },
  {
    key: "addedAskName",
    label: "Details added, asking for a name again",
    to: "People not in your contacts",
    when: "The reply when they send more details before giving a name.",
    text: "Added to work order #{number}. What is your first and last name?",
    fields: [number],
    required: ["number"],
    footer: false,
  },
  {
    key: "openedAskPlace",
    label: "Work order opened, asking where",
    to: "Anyone who texts in",
    when: "The reply when the text doesn't name a building or room you have listed.",
    text: "Work order #{number} opened: {title}. Which building and room is it in?",
    fields: [number, { name: "title", means: "what they texted", sample: "Leak under the sink" }],
    required: ["number"],
    footer: false,
  },
  {
    key: "gotNameAskPlace",
    label: "Name saved, asking where",
    to: "People not in your contacts",
    when: "The reply once they give their name, when the building or room still isn't known.",
    text: "Thanks, {name}. Which building and room is work order #{number} in?",
    fields: [{ name: "name", means: "their first name", sample: "Maria" }, number],
    required: ["number"],
    footer: false,
  },
  {
    key: "gotPlace",
    label: "Location saved",
    to: "Anyone who texts in",
    when: "The reply once they say where it is.",
    text: "Got it: {place}. Send a photo and any other details now and they will be added to work order #{number}.",
    fields: [{ name: "place", means: "the building or room, when it matches one you have listed", sample: "Worship Center › Kitchen" }, number],
    required: ["number"],
    footer: false,
  },
];

export const MAX_TEMPLATE = 300;
export const MAX_NAME = 40;

export type SmsOrg = { smsName: string | null; smsTemplates: Record<string, string> } | null | undefined;

export function senderName(org: SmsOrg, fallback: string): string {
  return org?.smsName?.trim() || fallback;
}

/** A sender name carriers will accept: short, plain, no links. Returns the problem, or null. */
export function nameProblem(name: string): string | null {
  if (name.length < 3) return "Use at least 3 characters.";
  if (name.length > MAX_NAME) return `Keep it to ${MAX_NAME} characters.`;
  if (!/^[\p{L}\p{N} &'.,-]+$/u.test(name)) return "Use letters, numbers, spaces and & ' . , - only.";
  return null;
}

/** What is wrong with a reworded message, or null. */
export function templateProblem(t: Template, text: string): string | null {
  if (text.length > MAX_TEMPLATE) return `Keep it to ${MAX_TEMPLATE} characters.`;
  const known = new Set(t.fields.map((f) => f.name));
  for (const m of text.matchAll(/\{([^{}]*)\}/g)) if (!known.has(m[1])) return `{${m[1]}} isn't a blank this message can fill in.`;
  if (/[{}]/.test(text.replace(/\{[^{}]*\}/g, ""))) return "There is a stray { or } in the message.";
  for (const r of t.required) if (!text.includes(`{${r}}`)) return `Keep {${r}} in the message.`;
  return null;
}

/** Fills the blanks. A sentence whose blank has no value (no link yet, say) is left out. */
export function fill(text: string, values: Record<string, string | null | undefined>): string {
  let out = text;
  for (const [name, value] of Object.entries(values)) {
    if (value == null || value === "") out = out.replace(new RegExp(`[^.!?]*\\{${name}\\}[^.!?]*[.!?]*\\s*`, "g"), "");
  }
  out = out.replace(/\{([^{}]*)\}/g, (_, name: string) => values[name] ?? "");
  return out.replace(/\s+/g, " ").trim();
}

export function templateText(org: SmsOrg, key: TemplateKey, values: Record<string, string | null | undefined>): string {
  const t = TEMPLATES.find((x) => x.key === key)!;
  const own = org?.smsTemplates?.[key]?.trim();
  return fill(own && !templateProblem(t, own) ? own : t.text, values);
}

/** How a message will read with sample values, for the edit screen. */
export function preview(t: Template, text: string, name: string): string {
  const body = fill(text.trim() || t.text, Object.fromEntries(t.fields.map((f) => [f.name, f.sample])));
  return `${name}: ${body}${t.footer ? ` ${FOOTER}` : ""}`;
}
