import type { TextBlock } from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import type { Opportunity } from "./owner-model";

export type Candidate = { person?: string; phone: string; email: string; contact: string; href: string; quote: string };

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
    if (fields.length !== 3 && fields.length !== 4) continue;
    const [phone, email, role, name] = fields;
    if ((!phone && !email) || (email && !mailbox.safeParse(email).success)) continue;
    const key = phone.replace(/\D/g, "").replace(/^1/, "") + "|" + email.toLowerCase();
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
      results.push({ ...(person && { person }), phone, email, contact, href: source.url, quote });
      seen.add(key);
      if (results.length === 3) return results;
      break;
    }
  }
  return results;
}
