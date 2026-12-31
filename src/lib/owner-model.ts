import { z } from "zod";
import { rankDomain, rankKeyword, type LeadRank } from "./owner-rank";

export const cities = ["McAllen", "Edinburg", "Mission", "Palmview", "Pharr", "Weslaco"] as const;
// Keep the automatic permit and bid scans in the original service area.
export const leadCities = [
  ...cities, "Alamo", "Alton", "Brownsville", "Donna", "Elsa", "Harlingen", "Hidalgo", "La Feria",
  "La Joya", "Los Fresnos", "Mercedes", "Palmhurst", "Peñitas", "Port Isabel", "Raymondville",
  "Rio Grande City", "Roma", "San Benito", "San Juan", "South Padre Island",
] as const;
export const siteTypes = ["Unknown", "Single site", "Multiple sites", "Mobile"] as const;
export const webTypes = ["Unchecked", "Website", "Needs work", "Broken website", "Booking only", "Social only", "No site found", "Confirmed no site"] as const;
export const tradeTypes = ["Unknown", "Not a trade", "Trade", "Commercial trade"] as const;
export const opportunityLevels = ["Unknown", "Handled", "Partial gap", "Confirmed gap"] as const;
export const accessLevels = ["Automatic", "Unknown", "Office only", "Named contact", "Direct access"] as const;
export const marketFacts = z.object({
  site: z.enum(siteTypes),
  web: z.enum(webTypes),
  trade: z.enum(tradeTypes),
  rating: z.number().min(1).max(5).optional(),
  reviews: z.number().int().min(0).max(10000000).optional(),
  capture: z.enum(opportunityLevels).optional(),
  booking: z.enum(opportunityLevels).optional(),
  access: z.enum(accessLevels).optional(),
});
export type MarketFacts = z.infer<typeof marketFacts>;
// The new fields are optional on older imports and forms. Keep automatic
// defaults absent, so editing a follow-up does not create a manual override.
export function readMarketForm(raw: Record<string, FormDataEntryValue>, previous?: MarketFacts) {
  const optional = (key: "capture" | "booking" | "access", fallback: string) =>
    raw[key] === fallback ? undefined : raw[key] ?? previous?.[key];
  return marketFacts.safeParse({
    site: raw.site, web: raw.web, trade: raw.trade,
    rating: raw.rating ? Number(raw.rating) : undefined,
    reviews: raw.reviews ? Number(raw.reviews) : undefined,
    capture: optional("capture", "Unknown"),
    booking: optional("booking", "Unknown"),
    access: optional("access", "Automatic"),
  });
}
export const stages = ["New", "Contacted", "Walkthrough", "Quoted", "Won", "Pass"] as const;
export const signals = ["Bid", "Subcontract", "Vendor intake", "Project", "Referral", "Permit", "Prospect"] as const;

const text = (limit: number) => z.string().trim().max(limit);
const email = z.email().max(254).or(z.literal(""));
const phone = z
  .string()
  .trim()
  .regex(/^[0-9()+ .-]{0,30}$/)
  .refine((s) => !s || s.replace(/\D/g, "").length >= 7);
const link = z
  .string()
  .max(2048)
  .url()
  .refine((raw) => {
    try {
      const url = new URL(raw);
      return url.protocol === "https:" && !url.username && !url.password && !/[\s\\]/.test(raw);
    } catch {
      return false;
    }
  });
const date = z.iso.date().or(z.literal(""));
export const segments = [
  "Property management",
  "Apartments",
  "Retail center",
  "Venue",
  "Fitness",
  "Office",
  "Education",
  "Clinic",
  "",
] as const;
export const businessContact = z.object({
  person: text(100),
  contact: text(140),
  phone,
  email,
  source: link.or(z.literal("")),
  verifiedOn: date,
});

// Keep public research separate from a saved contact and the recipient of a draft.
export const decision = z.object({
  person: text(100).default(""),
  role: text(140).min(1),
  direct: phone.default(""),
  email: email.default(""),
  office: phone.default(""),
  officeEmail: email.default(""),
  best: text(500).min(1),
  note: text(500).default(""),
  checked: z.iso.date(),
  sources: z.array(link).max(8),
}).refine(d => !(d.direct || d.email) || !!d.person)
  .refine(d => d.sources.length > 0 || !(d.person || d.direct || d.email || d.office || d.officeEmail));
export type Decision = z.output<typeof decision>;

export const lookup = z.object({
  name: text(140).min(1),
  cities: z.array(z.enum(leadCities)).min(1),
  at: z.iso.datetime(),
  attempt: z.number().int().min(0).max(3),
  status: z.enum(["Searching", "Retrying", "Unavailable", "Checked"]),
  result: decision.optional(),
}).refine(item => (item.status === "Checked") === !!item.result);
export type Lookup = z.output<typeof lookup>;
export const opportunity = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,72}$/),
    name: text(140).min(1),
    cities: z.array(z.enum(leadCities)).min(1).max(leadCities.length),
    market: marketFacts.optional(),
    callBatch: z.iso.date().optional(),
    decision: decision.optional(),
    service: text(60).min(1),
    kind: z.enum(signals),
    reason: text(380).min(1),
    step: text(700).default(""),
    checked: z.iso.date(),
    deadline: date.default(""),
    target: date.default(""),
    segment: z.enum(segments).optional(),
    person: text(100).optional(),
    verifiedOn: date.optional(),
    callOn: date.optional(),
    contact: text(140).default(""),
    phone: phone.default(""),
    email: email.default(""),
    cc: z.array(z.email()).max(4).default([]),
    draft: text(1800).default(""),
    sources: z
      .array(z.object({ label: text(60), href: link }))
      .max(6)
      .default([]),
    portal: link.or(z.literal("")).default(""),
  })
  .refine((o) => Boolean(o.phone || o.email || o.portal), { message: "Enter a phone, email or secure contact link." });
export const messageCopy = z.object({
  channel: z.enum(["Email", "Text"]),
  to: text(254).min(1),
  cc: z.array(z.email()).max(4),
  subject: text(180).refine((s) => !/[\r\n]/.test(s)),
  body: text(1800).min(1),
});
export const review = messageCopy.extend({
  token: z.uuid(),
  at: z.iso.datetime(),
  sender: text(320),
  state: z.enum(["Review", "Sending", "Uncertain"]),
});
export const outcomes = ["Spoke", "Voicemail", "No answer", "Walkthrough booked", "Do not contact"] as const;
export const touch = z.object({
  at: z.iso.datetime(),
  action: z.enum([
    ...outcomes,
    "Email accepted",
    "Email failed",
    "Email uncertain",
    "Text approved",
    "Cleared after check",
  ]),
  to: text(254),
  message: messageCopy.optional(),
});
export type MessageCopy = z.infer<typeof messageCopy>;
export type Review = z.infer<typeof review>;
export type Touch = z.infer<typeof touch>;
export const tracking = z.object({
  stage: z.enum(stages),
  next: date,
  notes: text(4000),
  clientId: z.uuid().or(z.literal("")),
  researched: businessContact.optional(),
  businessName: text(140).min(1).optional(),
  removedSources: z.array(link).optional(),
  rejectedNumbers: z.array(z.string().regex(/^\d{7,10}$/)).optional(),
  findings: marketFacts.optional(),
  rankKeyword: rankKeyword.optional(),
  rankDomain: rankDomain.optional(),
  blocked: z.boolean().optional(),
  removed: z.boolean().optional(),
  review: review.optional(),
  history: z.array(touch).max(100).optional(),
});
export const profile = z.object({
  contact: text(140),
  email,
  phone,
  services: text(800),
  fee: z.string().regex(/^(?:\d{1,8}(?:\.\d{1,2})?)?$/),
  renewal: date,
  notes: text(4000),
});
export type Opportunity = z.output<typeof opportunity>;
export type Profile = z.output<typeof profile>;
export type Tracking = z.output<typeof tracking>;
export type Lead = Opportunity & Tracking & { revision: number; lookup?: Lookup; rank?: LeadRank };
export function decisionFor(l: Lead) {
  return l.lookup?.result ?? l.decision;
}
export const numberKey = (n: string) => n.replace(/\D/g, "").slice(-10);

// A single listing can supply the portal, the contact evidence and a card link.
export function leadReferences(l: Lead) {
  const refs = new Map<string, string>();
  for (const s of l.sources) refs.set(s.href, s.label || "Business source");
  if (l.portal) refs.set(l.portal, "Business link");
  for (const href of decisionFor(l)?.sources ?? []) if (!refs.has(href)) refs.set(href, "Research");
  if (l.researched?.source) refs.set(l.researched.source, "Saved contact");
  return refs;
}
export function leadNumbers(l: Lead) {
  const d = decisionFor(l);
  return [l.phone, d?.direct, d?.office].filter((s): s is string => !!s).map(numberKey);
}
export function leadEmails(l: Lead) {
  const d = decisionFor(l);
  return [l.email, d?.email, d?.officeEmail].filter((s): s is string => !!s).map(s => s.toLowerCase());
}
export const initial: Tracking = { stage: "New", next: "", notes: "", clientId: "" };
export const blank: Profile = { contact: "", email: "", phone: "", services: "", fee: "", renewal: "", notes: "" };
export const scanSources = ["E-CON", "Four Pillars", "TABC", "Texas sales permits"] as const;
export type ScanSource = (typeof scanSources)[number];
export const scanKey = "discovery:daily";
export const dailyScan = z.object({
  day: z.iso.date(),
  at: z.iso.datetime(),
  attempt: z.number().int().positive(),
  ids: z.array(z.string().max(72)),
  fullScan: z.boolean().default(false),
  failed: z.array(z.enum(scanSources)).max(scanSources.length),
  issues: z.array(z.string().max(60)).max(scanSources.length).default([]),
});
export type DailyScan = z.output<typeof dailyScan>;
export const savedLead = z.object({ card: opportunity, progress: tracking });
export function readFeed(raw: string | undefined) {
  if (!raw) return { cards: [] as Opportunity[], problem: false };
  try {
    const parsed = z.array(opportunity).parse(JSON.parse(raw));
    if (new Set(parsed.map((l) => l.id)).size !== parsed.length) throw new Error("Duplicate opportunity");
    return { cards: parsed, problem: false };
  } catch {
    return { cards: [] as Opportunity[], problem: true };
  }
}
export function finalStage(s: Tracking["stage"]) {
  return s === "Pass" || s === "Won";
}
export function due(lead: Lead, today: string) {
  return !lead.blocked && !finalStage(lead.stage) && !!lead.next && lead.next <= today;
}
export function inquiry(o: Opportunity) {
  const query = new URLSearchParams({
    ...(o.cc.length ? { cc: o.cc.join(",") } : {}),
    subject: o.name + " | " + o.service,
    body: o.draft,
  });
  return "mailto:" + o.email + "?" + query.toString().replaceAll("+", "%20");
}
