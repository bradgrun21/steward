import type { BillRow } from "@/app/actions/invoice-upload";
import type { BillTarget } from "./invoices";
import { dollars } from "./money";

const key = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const vendorKey = (s: string) => key(s.replace(/&/g, " and ")).replace(/ (?:llc|inc|ltd|incorporated|corp)$/, "");
const sameVendor = (name: string, t: BillTarget) => !!vendorKey(name) && !!t.vendorName && vendorKey(name) === vendorKey(t.vendorName);

// Bare invoice, PO, unit and vendor job numbers aren't customer work orders.
function reference(row: BillRow) {
  const numbers = new Set<number>();
  if (row.workOrderNumber != null) numbers.add(row.workOrderNumber);
  for (const source of [row.subject, row.sourceFilename]) {
    const text = (source ?? "").replace(/_/g, " ");
    // Inspect each label even if it isn't followed by a valid integer. A
    // malformed WO must not silently fall back to the vendor's sole job.
    for (const m of text.matchAll(/\b(?:w[./ -]?o\.?|work[ -]?orders?)(?!\p{L})/giu)) {
      const tail = text.slice(m.index + m[0].length);
      const id = tail.match(/^\s*(?:no\.?|number)?\s*[:#-]?\s*(\d+)/i);
      if (!id) return "conflict";
      if (/^(?:[\p{L}\p{N}]|[-/][\p{L}\p{N}]|\s*(?:[-–—/.,;]|and|or|&|to|through)\s*#?\d|\s+#?\d)/iu.test(tail.slice(id[0].length))) {
        return "conflict";
      }
      numbers.add(Number(id[1]));
    }
  }
  const [number] = numbers;
  if (!numbers.size) return null;
  if (numbers.size > 1 || !Number.isSafeInteger(number) || number <= 0 || number > 2147483647) return "conflict";
  return number;
}

/** Suggest a target, never create or record an order. A conflicting reference
 * always stops selection, even when there is only one job for the contractor. */
export function suggestBill(row: BillRow, targets: BillTarget[]): { attachTo: string; reason: string } {
  const hold = (reason: string) => ({ attachTo: "", reason });
  const ref = reference(row);
  const eligible = (t: BillTarget) => row.kind === "quote" || !t.billed;
  if (ref === "conflict") return hold("Work order references are unclear or disagree. Choose the job.");
  if (ref !== null) {
    const matches = targets.filter((t) => t.number === ref);
    if (matches.length !== 1) return hold("Check work order #" + ref + " for this client.");
    const t = matches[0];
    if (!eligible(t)) return hold("Work order #" + ref + " already has an invoice.");
    if (row.vendor && t.vendorName && !sameVendor(row.vendor, t)) return hold("Different vendor on #" + ref + ". Check the job.");
    return { attachTo: t.id, reason: "Work order #" + ref + (sameVendor(row.vendor, t) ? " and vendor match." : " matches. Check the vendor.") };
  }

  const mine = targets.filter((t) => sameVendor(row.vendor, t));
  const jobs = mine.filter(eligible);
  if (!jobs.length) return hold("Choose the work order for this document.");

  // Narrow same-vendor jobs only with corroborating evidence. Similar amounts
  // alone must never pick between sites, units or scopes of work.
  const text = " " + key([row.subject, row.description, ...row.items.map((i) => i.description)].join(" ")) + " ";
  const units = new Set(row.items.flatMap((i) => [i.assetId, ...(i.assetIds ?? [])]).filter(Boolean));
  const matches = mine.filter((t) => {
    if (t.assetId && units.has(t.assetId)) return true;
    const site = key(t.site ?? t.location ?? "");
    const title = key(t.title);
    return (site.length >= 4 && text.includes(" " + site + " ")) ||
      (title.includes(" ") && text.includes(" " + title + " "));
  });
  if (matches.length && !matches.some(eligible)) return hold("Matching job details point to an order already billed.");
  if (matches.length === 1) return { attachTo: matches[0].id, reason: "Vendor and job details match." };
  if (jobs.length === 1) return { attachTo: jobs[0].id, reason: "Only eligible work order for this vendor." };
  return hold("Multiple jobs for this vendor. Choose the work order.");
}

function cents(s: string) {
  const value = s.trim().replace(/[$,\s]/g, "");
  const n = Number(value);
  return value && Number.isFinite(n) && Math.abs(n) < 20_000_000 ? Math.round(n * 100) : null;
}

const charges = [
  ["parts", /\b(?:parts|materials)\b/i, "partsCents"],
  ["labor", /\blabou?r\b/i, "laborCents"],
  ["service call", /\b(?:service call|trip fee|diagnostic fee|service fee|call out)\b/i, "serviceCents"],
] as const;

/** Same checks in the editor and on approval. Missing prices are unknown,
 * not zero. Compare each known category separately and never sum estimates. */
export function reviewBill(row: BillRow, target?: BillTarget): { flags: string[]; notes: string[] } {
  const flags: string[] = [];
  const notes: string[] = [];
  const amount = cents(row.amount);
  const quote = row.kind === "quote";
  if (row.duplicate) flags.push(row.duplicate);
  if (quote) notes.push("Filing a quote does not authorize work or record a bill.");
  const ref = reference(row);
  if (ref === "conflict") flags.push("Work order references are unclear or disagree.");
  else if (ref !== null && target?.number !== ref) flags.push("This document references work order #" + ref + ".");
  const items = row.items.filter((i) => i.description.trim() || i.amount.trim());
  const lines = items.map((i) => cents(i.amount));
  if (lines.length && amount !== null) {
    if (lines.every((c) => c !== null)) {
      const sum = lines.reduce((s, c) => s + c, 0);
      if (sum !== amount) flags.push("Line items add up to " + dollars(sum) + ". Check the " + dollars(amount) + " total.");
    } else notes.push("Some line amounts are missing. Check the total.");
  }
  if (!target) return { flags, notes };
  if (!quote && target.billed) flags.push("Work order #" + target.number + " already has an invoice.");
  if (row.vendor && target.vendorName && !sameVendor(row.vendor, target)) {
    flags.push("The vendor on #" + target.number + " is " + target.vendorName + ".");
  }
  if (amount === null) return { flags, notes };

  if (target.nteCents != null && amount > target.nteCents) {
    flags.push(dollars(amount - target.nteCents) + " over the " + dollars(target.nteCents) + " spending limit.");
  }

  const service = row.scope === "service";
  const unknown = row.scope === "unknown" || row.kind === "unknown";
  const filed = service ? target.serviceQuoteCents : target.quoteCents;
  const estimate = service ? target.serviceCents : target.estimateCents;
  const baseline = filed ?? estimate;
  if (unknown) {
    const workPrice = target.quoteCents ?? target.estimateCents;
    const fee = target.serviceQuoteCents ?? target.serviceCents;
    const references = [
      ...(workPrice != null ? ["work " + dollars(workPrice)] : []),
      ...(fee != null ? ["service call " + dollars(fee)] : []),
    ];
    if (references.length) flags.push("Check the scope before comparing prices (" + references.join(", ") + ").");
    else notes.push("No comparable price on file.");
  } else if (baseline == null) {
    notes.push(service ? "No service fee on file." : "No estimate on file for this work.");
  } else {
    const label = filed != null ? "filed quote" : service ? "reported service fee" : "contractor estimate";
    if (amount > baseline) flags.push(dollars(amount - baseline) + " above the " + dollars(baseline) + " " + label + ".");
    else notes.push((amount === baseline ? "Matches" : dollars(baseline - amount) + " below") + " the " + dollars(baseline) + " " + label + ".");
  }
  if (target.unclassifiedQuoteCents != null) {
    notes.push("Check the scope of the " + dollars(target.unclassifiedQuoteCents) + " quote on file.");
  }

  if (!unknown && !service) {
    for (const [label, pattern, field] of charges) {
      const expected = target[field];
      if (expected == null) continue;
      // "Parts and labor" is a bundled price, not two line items.
      let total = 0;
      for (const [i, line] of items.entries()) {
        const description = key(line.description);
        if (pattern.test(description) && charges.filter(([, re]) => re.test(description)).length === 1) total += lines[i] ?? 0;
      }
      if (total > expected) flags.push(dollars(total) + " for " + label + " exceeds the reported " + dollars(expected) + ".");
    }
  }
  return { flags, notes };
}
