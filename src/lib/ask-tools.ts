// The look-ups Ask Steward can run, worked over rows already loaded for one
// organisation. Pure functions: easy to test, and they cannot reach anything
// that wasn't handed to them.

export type AskJob = {
  id: string;
  number: number;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  trade: string | null;
  place: string | null; // "Building > Room"
  unit: string | null;
  unitCode: string | null;
  vendor: string | null;
  opened: string; // YYYY-MM-DD
  closed: string | null;
  cents: number | null;
  invoiceDate: string | null;
};

export type JobQuery = { text?: string; status?: string; vendor?: string; place?: string; trade?: string; unit?: string; from?: string; to?: string; limit?: number };

const has = (hay: string | null, needle?: string) => !needle || (hay ?? "").toLowerCase().includes(needle.toLowerCase().trim());
const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

/** Tidies what the model sent into a query; anything odd is dropped rather than trusted. */
export function readQuery(input: unknown): JobQuery {
  const i = (input ?? {}) as Record<string, unknown>;
  const limit = typeof i.limit === "number" && i.limit > 0 ? Math.min(Math.floor(i.limit), 40) : 20;
  return { text: s(i.text), status: s(i.status), vendor: s(i.vendor), place: s(i.place), trade: s(i.trade), unit: s(i.unit), from: day(i.from), to: day(i.to), limit };
}

export function filterJobs(jobs: AskJob[], q: JobQuery, by: "opened" | "billed" = "opened"): AskJob[] {
  const words = (q.text ?? "").toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  return jobs.filter((j) => {
    const when = by === "billed" ? (j.invoiceDate ?? j.closed ?? j.opened) : j.opened;
    if (q.from && when < q.from) return false;
    if (q.to && when > q.to) return false;
    if (q.status === "open" && !["open", "in_progress", "on_hold"].includes(j.status)) return false;
    if (q.status === "closed" && !["done", "cancelled"].includes(j.status)) return false;
    if (!has(j.vendor, q.vendor) || !has(j.place, q.place) || !has(j.trade, q.trade)) return false;
    if (q.unit && !has(j.unit, q.unit) && !has(j.unitCode, q.unit)) return false;
    const hay = `${j.title} ${j.description ?? ""} ${j.unit ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

const dollars = (cents: number) => Math.round(cents) / 100;

export function findJobs(jobs: AskJob[], q: JobQuery) {
  const all = filterJobs(jobs, q).sort((a, b) => (a.opened === b.opened ? b.number - a.number : a.opened < b.opened ? 1 : -1));
  return {
    total: all.length,
    shown: Math.min(all.length, q.limit ?? 20),
    work_orders: all.slice(0, q.limit ?? 20).map((j) => ({
      number: j.number,
      title: j.title,
      status: j.status,
      priority: j.priority,
      trade: j.trade,
      place: j.place,
      unit: j.unit,
      vendor: j.vendor,
      opened: j.opened,
      closed: j.closed,
      billed: j.cents === null ? null : dollars(j.cents),
    })),
  };
}

export type Group = "vendor" | "trade" | "place" | "month" | "unit";

export function spending(jobs: AskJob[], q: JobQuery, group: Group) {
  const billed = filterJobs(jobs, q, "billed").filter((j) => j.cents !== null);
  const totals = new Map<string, { cents: number; jobs: number }>();
  for (const j of billed) {
    const key =
      group === "vendor" ? (j.vendor ?? "No vendor") : group === "trade" ? (j.trade ?? "No trade") : group === "unit" ? (j.unit ?? "No unit") : group === "month" ? (j.invoiceDate ?? j.closed ?? j.opened).slice(0, 7) : (j.place?.split(" > ")[0] ?? "No place");
    const t = totals.get(key) ?? { cents: 0, jobs: 0 };
    t.cents += j.cents!;
    t.jobs++;
    totals.set(key, t);
  }
  const rows = [...totals.entries()].map(([name, t]) => ({ name, total: dollars(t.cents), jobs: t.jobs }));
  rows.sort((a, b) => (group === "month" ? (a.name < b.name ? -1 : 1) : b.total - a.total));
  return { total: dollars(billed.reduce((n, j) => n + j.cents!, 0)), bills: billed.length, by: group, groups: rows.slice(0, 40) };
}
