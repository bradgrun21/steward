// Checks a recorded bill against what is already known. Each check is plain
// arithmetic so the reason can be shown to the person deciding.

export type Bill = {
  id: string;
  number: number;
  vendorId: string | null;
  cents: number;
  invoiceNumber: string | null;
  invoiceDate: string | null; // YYYY-MM-DD
  nte: number | null; // whole dollars
};

const tidy = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^([a-z]*)0+/, "$1");
const days = (a: string, b: string) => Math.abs(new Date(`${a}T12:00:00Z`).getTime() - new Date(`${b}T12:00:00Z`).getTime()) / 86_400_000;
export const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Another bill from the same vendor with the same invoice number, or the same amount within a week. */
export function duplicateBill(bill: Bill, others: Bill[]): { other: Bill; why: string } | null {
  if (!bill.vendorId) return null;
  const same = others.filter((o) => o.id !== bill.id && o.vendorId === bill.vendorId);
  if (bill.invoiceNumber && tidy(bill.invoiceNumber)) {
    const other = same.find((o) => o.invoiceNumber && tidy(o.invoiceNumber) === tidy(bill.invoiceNumber!));
    if (other) return { other, why: `Invoice number ${bill.invoiceNumber} from this vendor is already recorded on #${other.number}.` };
  }
  if (bill.invoiceDate) {
    const other = same.find(
      (o) =>
        o.cents === bill.cents &&
        o.invoiceDate &&
        days(o.invoiceDate, bill.invoiceDate!) <= 7 &&
        // two different invoice numbers are two different bills
        !(o.invoiceNumber && bill.invoiceNumber && tidy(o.invoiceNumber) !== tidy(bill.invoiceNumber)),
    );
    if (other) return { other, why: `The same vendor billed the same amount (${money(bill.cents)}) within a week, on #${other.number}.` };
  }
  return null;
}

export function overLimit(bill: Bill): string | null {
  if (bill.nte === null || bill.cents <= bill.nte * 100) return null;
  return `The bill is ${money(bill.cents)}. The limit set for this job was ${money(bill.nte * 100)}, so it is ${money(bill.cents - bill.nte * 100)} over.`;
}

/** Well above what similar jobs cost: more than half again the usual price, and at least $100 more. */
export function highPrice(cents: number, pastDollars: number[]): { typical: number; why: string } | null {
  if (pastDollars.length < 2) return null;
  const sorted = [...pastDollars].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const typical = sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  const amount = cents / 100;
  if (amount <= typical * 1.5 || amount - typical < 100) return null;
  return {
    typical,
    why: `${money(cents)} is ${Math.round((amount / typical - 1) * 100)}% more than similar jobs usually cost here (about ${money(typical * 100)}, from ${pastDollars.length} past jobs).`,
  };
}

export function coveredByWarranty(invoiceDate: string | null, units: { name: string; warrantyExpires: string | null }[]): string | null {
  if (!invoiceDate) return null;
  const covered = units.filter((u) => u.warrantyExpires && u.warrantyExpires >= invoiceDate);
  if (!covered.length) return null;
  const u = covered[0];
  return `${u.name} is under warranty until ${u.warrantyExpires}. Check whether this work should have been covered before paying.`;
}
