import type { TextBlock } from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import type { Decision, Opportunity } from "./owner-model";

export type Candidate = { person?: string; phone: string; email: string; contact: string; href: string; quote: string;
  directPhone?: boolean; directEmail?: boolean; title?: string };

// Project explicitly. The caller holds a full private record, including follow-up notes.
export function researchInput({ name, cities }: Pick<Opportunity, "name" | "cities">) {
  return JSON.stringify({ name, cities });
}

function publicSource(href: string) {
  if (href.length > 2048 || !/^https:\/\//i.test(href) || /[\s\\]/.test(href) || !URL.canParse(href)) return false;
  const u = new URL(href);
  return (
    !u.username &&
    !u.password &&
    !u.port &&
    /\.[a-z]{2,}$/i.test(u.hostname) &&
    !/\.(?:local|internal|localhost)$/i.test(u.hostname)
  );
}

const phonePattern = /(?:^|[^\d])((?:\+?1[ .-]?)?(?:\([2-9]\d\d\)|[2-9]\d\d)[ .-]?[2-9]\d\d[ .-]?\d{4})(?!\d)/g;
const emailPattern = /[\w.!#$%&'*+/=?^_{|}~-]+@[\w.-]+\.[a-z]{2,}/gi;
const mailbox = z.email().max(254);

// The model nominates a contact. Only a matching, single web citation may supply evidence.
// Never use a URL from model prose, or join a phone and email supported by different pages.
export function readCandidates(blocks: Pick<TextBlock, "text" | "citations">[]): Candidate[] {
  const results: Candidate[] = [];
  const seen = new Set<string>();
  let pending = "";
  for (const block of blocks) {
    pending += block.text;
    if (!block.citations?.length) continue;
    const fields = pending
      .trim()
      .split("\n")
      .at(-1)!
      .split("|")
      .map((value) => value.trim());
    pending = "";
    if (fields.length < 3 || fields.length > 5) continue;
    const [phone, email, role, name, channel] = fields;
    if (email && !mailbox.safeParse(email).success) continue;
    const key = phone.replace(/\D/g, "").replace(/^1/, "") + "|" + email.toLowerCase() + "|" + (name || "");
    if (seen.has(key)) continue;
    for (const source of block.citations) {
      if (source.type !== "web_search_result_location" || !publicSource(source.url)) continue;
      const quote = source.cited_text?.trim();
      if (
        !quote ||
        quote.length > 600 ||
        /\b(?:personal|private (?:phone|email)|mobile|cell|fax|emergency)\b/i.test(quote)
      )
        continue;
      if (phone && !Array.from(quote.matchAll(phonePattern)).some((m) => m[1] === phone)) continue;
      if (email && !quote.match(emailPattern)?.includes(email)) continue;
      const contact =
        role && /^[\p{L} .,'’&()-]{1,100}$/u.test(role) && quote.includes(role) ? role : "Business contact";
      const person =
        name &&
        contact !== "Business contact" &&
        name.length <= 100 &&
        /^[\p{L}][\p{L}.'’-]+(?: [\p{L}.'’-]+){1,5}$/u.test(name) &&
        quote.includes(name)
          ? name
          : "";
      if (!phone && !email && !person) continue;
      const local = email.split("@")[0].toLowerCase();
      const direct = channel === "direct" && person;
      const directPhone = direct && phone && /\bdirect(?: line| phone| tel)?\s*[:.-]?\s*$/i.test(quote.split(phone)[0]);
      const directEmail = direct && email && person.toLowerCase().split(" ").some(s => s.length >= 3 && local.includes(s))
        && !/^(info|admin|manager|office|sales|hello|contact|support|service|team|dispatch|bids|estimat\w*)[.\d_-]*$/i.test(local);
      results.push({ ...(person && { person }), phone, email, contact, href: source.url, quote,
        ...(source.title && { title: source.title.slice(0, 240) }),
        ...(directPhone && { directPhone: true }), ...(directEmail && { directEmail: true }) });
      seen.add(key);
      if (results.length === 3) return results;
      break;
    }
  }
  return results;
}

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const rolePattern = /\b(owner|founder|principal|manager|director|president|administrator|operations|procurement|purchasing|partner|ceo|coo|superintendent)\b/i;

// Match a single citation. A shared directory page may list multiple tenants.
function street(s: string) {
  return plain(s.replaceAll("#", " unit ")).replace(/\b(north|south|east|west)\b/g, x => x[0])
    .replace(/\b(street|road|avenue|boulevard|drive|expressway|highway|suite|ste)\b/g, x =>
      ({ street: "st", road: "rd", avenue: "ave", boulevard: "blvd", drive: "dr", expressway: "expy",
        highway: "hwy", suite: "unit", ste: "unit" }[x] ?? x));
}

export function matchesSite(l: Opportunity, candidate: Candidate) {
  const body = " " + plain((candidate.title ?? "") + " " + candidate.quote) + " ";
  const business = plain(l.name.split("·")[0]).replace(/\b(llc|inc|corp|ltd)\b/g, "").trim();
  if (!business || !body.includes(" " + business + " ") ||
    !l.cities.some(c => body.includes(" " + plain(c) + " "))) return false;
  if (l.kind !== "Permit") return true;
  const address = street(l.reason.split(",")[0]);
  return /^\d+ .+/.test(address) && (" " + street(candidate.quote) + " ").includes(" " + address + " ");
}

export function decide(l: Opportunity, blocks: Pick<TextBlock, "text" | "citations">[], checked: string): Decision {
  const options = readCandidates(blocks).filter(c => matchesSite(l, c));
  const named = options.find(c => c.person && rolePattern.test(c.contact));
  const person = named?.person ?? "";
  const role = named?.contact || (l.kind === "Bid" ? "Procurement" : "Owner or operations manager");
  const same = options.filter(c => c.person === person && c.href === named?.href && c.contact === role);
  const direct = same.find(c => c.directPhone)?.phone || "";
  const email = same.find(c => c.directEmail)?.email || "";
  const office = options.find(c => c.phone && !c.directPhone && (!c.person || c.person === person))?.phone || "";
  const officeEmail = options.find(c => c.email && !c.person &&
    /^(info|admin|manager|office|sales|hello|contact|support|service|team|dispatch|bids|estimating)@/i.test(c.email))?.email || "";
  const target = person || "the " + role.toLowerCase();
  const best = ["Bid", "Subcontract", "Vendor intake"].includes(l.kind)
    ? "Follow the listed submission instructions first. Confirm the approved channel before approaching anyone."
    : direct ? "Call " + person + " on the published direct line."
    : email ? "Use the listed business email for " + person + " after confirming permission."
    : office || l.phone ? "Call the business line and ask for " + target + ". Ask for the best callback time if unavailable."
    : officeEmail || l.email ? "Ask the business inbox to route your inquiry to " + target + "."
    : "Confirm the operator and location on the official business page, then ask for " + target + ".";
  return { person, role, direct, email, office, officeEmail, checked, best,
    note: options.length ? "Automatic match. Check the cited listing before using the contact."
      : "No public match confirmed. Check the original listing before calling.",
    sources: [...new Set(options.map(c => c.href))] };
}
