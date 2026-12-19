import type { Asset } from "../db/schema";
import type { TextBlock } from "@anthropic-ai/sdk/resources/messages";

export const topics = ["Pricing", "Manuals", "Parts", "Specifications", "Maintenance", "Warranty", "Recalls"] as const;
export type Topic = (typeof topics)[number];
export type Finding = {
  topic: Topic;
  note: string;
  url: string;
  quote: string;
  price?: { period: "Original" | "Replacement"; cents: number; year: number; rank: number };
};

export function identity(a: Pick<Asset, "manufacturer" | "model" | "serialNumber" | "installDate">) {
  return JSON.stringify([a.manufacturer, a.model, a.serialNumber, a.installDate]);
}

const excluded =
  /install|labou?r|freight|delivery|shipping|permit|\btax|crane|turnkey|bundle|repair|service charge|used\b|refurb|rental|lease|deposit|per month|\/mo\b|\bkit\b|replacement part|compressor only|\bCAD\b|\bAUD\b/i;
const normalize = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
export function mentions(text: string, code: string | null) {
  if (!code || normalize(code).length < 3) return false;
  return new RegExp("(^|[^A-Z0-9])" + normalize(code).split("").join("[ ._-]*") + "(?![A-Z0-9])", "i").test(text);
}

export function invoicePrice(
  line: {
    description: string;
    detail: string | null;
    quantity: number | null;
    unitCents: number | null;
    amountCents: number | null;
  },
  model: string,
) {
  const text = line.description + " " + (line.detail ?? "");
  if (
    !mentions(text, model) ||
    excluded.test(text) ||
    /filter|belt|motor|parts?|board|coil|maintenance|thermostat|valve|capacitor/i.test(text)
  )
    return;
  const cents = line.unitCents ?? (line.quantity === 1 ? line.amountCents : null);
  if (cents && cents > 0 && (line.quantity == null || line.quantity >= 1)) return cents;
}

// Accept only individual cited claims. Never turn uncited prose into a price.
export function readFindings(
  blocks: Pick<TextBlock, "text" | "citations">[],
  model: string,
  installed: number | null,
  now: number,
  selected: readonly Topic[],
) {
  const rows: Finding[] = [];
  let pending = "";
  for (const block of blocks) {
    pending += block.text;
    if (!block.citations?.length) continue;
    const line = pending
      .trim()
      .split("\n")
      .pop()!
      .replace(/^[*#\s-]+/, "")
      .replaceAll("**", "");
    pending = "";
    const [tag, ...fields] = line.split("|").map((s) => s.trim());
    const topic = topics.find((t) => t.toLowerCase() === tag.toLowerCase());
    if (!topic || !selected.includes(topic) || !fields.join("").trim()) continue;
    for (const c of block.citations) {
      if (
        c.type !== "web_search_result_location" ||
        !c.cited_text ||
        !URL.canParse(c.url) ||
        new URL(c.url).protocol !== "https:"
      )
        continue;
      const quote = c.cited_text;
      const row: Finding = { topic, url: c.url, quote, note: fields.join(" · ").slice(0, 400) };
      if (topic === "Pricing") {
        const [period, basis, date, amount, ...reason] = fields;
        if (!basis || !date || !amount) continue;
        const year = Number(date);
        const exact = mentions(quote, model);
        const rank = ["manufacturer", "supplier", "comparable"].indexOf(basis.toLowerCase());
        if (rank < 0 || (rank < 2 && !exact) || excluded.test(line + " " + quote + " " + (c.title ?? ""))) continue;
        if (period !== "Original" && period !== "Replacement") continue;
        if (!Number.isInteger(year) || year < 1900 || year > now) continue;
        if (
          period === "Original" &&
          (!quote.includes(date) || (installed ? Math.abs(year - installed) > 1 : year >= now))
        )
          continue;
        if (period === "Replacement" && year < now - 1) continue;
        const cents = Math.round(Number(amount?.replace(/[$,]/g, "")) * 100);
        const matches = [...quote.matchAll(/(?:\$|USD\s*)\s*([\d,]+(?:\.\d{1,2})?)/gi)];
        if (
          !Number.isSafeInteger(cents) ||
          cents <= 0 ||
          !matches.some((m) => Math.round(Number(m[1].replaceAll(",", "")) * 100) === cents)
        )
          continue;
        row.price = { period, cents, year, rank };
        row.note = [basis, year, ...reason].join(" · ").slice(0, 400);
      }
      if (!rows.some((r) => r.url === row.url && r.note === row.note)) rows.push(row);
    }
  }
  return rows;
}

export function estimate(rows: Finding[], period: "Original" | "Replacement") {
  const prices = rows.filter((r) => r.price?.period === period);
  const exact = prices.filter((r) => r.price!.rank < 2);
  const best = exact.length ? exact : prices;
  if (!best.length) return null;
  const amounts = best.map((r) => r.price!.cents);
  const low = Math.min(...amounts),
    high = Math.max(...amounts);
  const sources = new Set(best.map((r) => new URL(r.url).hostname.replace(/^www\./, ""))).size;
  const confidence = !exact.length || high > low * 1.3 ? "Low" : sources > 1 && high <= low * 1.1 ? "High" : "Medium";
  return { low, high, confidence, sources };
}

// Compare possible endpoints without pretending that a range has a single known price.
export function priceChange(rows: Finding[]) {
  const original = estimate(rows, "Original");
  const replacement = estimate(rows, "Replacement");
  if (!original || !replacement) return null;
  const percent = (n: number) => ((n - 1) * 100).toFixed(1) + "%";
  const low = percent(replacement.low / original.high);
  const high = percent(replacement.high / original.low);
  return low === high ? low : low + " to " + high;
}
