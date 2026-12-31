import type { BillRow } from "@/app/actions/invoice-upload";

export type AccountingChoice = "" | "yes" | "no" | "unsure";
export type DuplicateMatch = {
  id: string;
  order: number | null;
  vendor: string;
  number: string;
  date: string;
  cents: number | null;
  location: string;
  filename: string;
  fileUrl: string;
  why: string;
};

type Selected = {
  roomIds?: string[];
  assetIds?: string[];
  assetId?: string | null;
  description: string;
  amount?: string;
  amountCents?: number | null;
};
export function billLocation(items: Selected[], places: Map<string, string | null>) {
  const used = items.filter((i) => i.description.trim() || i.amount?.trim() || i.amountCents != null);
  const rooms = new Set(used.flatMap((i) => i.roomIds ?? []));
  const units = new Set(
    used
      .flatMap((i) => (i.assetIds?.length ? i.assetIds : i.assetId ? [i.assetId] : []))
      .map((id) => places.get(id))
      .filter((id): id is string => !!id),
  );
  const options = [...new Set([...rooms, ...units])];
  return {
    options,
    suggested: options.length === 1 ? options[0] : "",
    source: rooms.size ? "From invoice lines" : "From equipment",
    ambiguous: options.length > 1,
  };
}

// No approval, acknowledgements, file identity or server-generated evidence in editable fields.
const fields = [
  "vendor",
  "invoiceNumber",
  "date",
  "amount",
  "description",
  "trade",
  "items",
  "vendorPhone",
  "vendorEmail",
  "vendorAddress",
  "attachTo",
  "kind",
  "scope",
  "newOrder",
  "accounting",
  "locationOverride",
] as const;

export function draftFields(row: BillRow) {
  return Object.fromEntries(fields.map((k) => [k, row[k]])) as Pick<BillRow, (typeof fields)[number]>;
}

export function restoreChoices(row: BillRow) {
  const invoice = row.kind === "invoice";
  return {
    newOrder: invoice && !row.attachTo && row.newOrder === true,
    accounting: (invoice && ["yes", "no", "unsure"].includes(row.accounting ?? "")
      ? row.accounting
      : "") as AccountingChoice,
    locationOverride: invoice && typeof row.locationOverride === "string" ? row.locationOverride : "",
  };
}

export function matchKey(row: BillRow) {
  return JSON.stringify([row.kind, row.vendor, row.invoiceNumber, row.date, row.amount]);
}

// Compare the precise candidates the reviewer saw, including changes to amounts.
export const duplicateEvidence = (row: BillRow) =>
  JSON.stringify(
    (row.matches ?? []).map((m) => [m.id, m.order, m.number, m.vendor, m.cents, m.date, m.location, m.why]),
  );
