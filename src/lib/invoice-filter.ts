// Narrowing the Invoices list by type, vendor and date. Used by the screen and
// by the spreadsheet download, so the file always matches what's shown.

export const INVOICE_SORTS = [
  { key: "", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "number", label: "Invoice number" },
  { key: "vendor", label: "Vendor (A to Z)" },
  { key: "amount", label: "Largest amount" },
] as const;

export type InvoiceFilter = { type: string; vendor: string; from: string; to: string; sort: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const NO_VENDOR = "none";

export function readFilter(sp: Record<string, string | undefined>): InvoiceFilter {
  const day = (v?: string) => (v && DAY.test(v) ? v : "");
  return { type: (sp.type ?? "").slice(0, 60), vendor: (sp.vendor ?? "").slice(0, 120), from: day(sp.from), to: day(sp.to), sort: INVOICE_SORTS.find((x) => x.key === sp.sort)?.key ?? "" };
}

export const isFiltered = (f: InvoiceFilter) => !!(f.type || f.vendor || f.from || f.to);

export function filterInvoices<T extends { category: string | null; vendor: string | null; date: string | null; invoiceNumber?: string | null; amount?: number }>(rows: T[], f: InvoiceFilter): T[] {
  const kept = rows.filter(
    (r) =>
      (!f.type || (r.category ?? "") === f.type) &&
      (!f.vendor || (f.vendor === NO_VENDOR ? !r.vendor : r.vendor === f.vendor)) &&
      (!f.from || (r.date ?? "") >= f.from) &&
      (!f.to || (!!r.date && r.date <= f.to)),
  );
  // rows arrive newest first; ones with no invoice number or vendor go last
  const text = (a: string | null | undefined, b: string | null | undefined) => Number(!a) - Number(!b) || (a ?? "").localeCompare(b ?? "", undefined, { numeric: true, sensitivity: "base" });
  if (f.sort === "oldest") kept.reverse();
  if (f.sort === "number") kept.sort((a, b) => text(a.invoiceNumber, b.invoiceNumber));
  if (f.sort === "vendor") kept.sort((a, b) => text(a.vendor, b.vendor));
  if (f.sort === "amount") kept.sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
  return kept;
}

/** The filter as a query string, for links that should keep it. */
export function filterQuery(f: InvoiceFilter, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({ ...extra, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }).toString();
  return q ? `?${q}` : "";
}
