// The sums behind a project: what each line was expected to cost against what
// it has cost, and where each step sits on the timeline. No database in here.

export const PROJECT_STATUS = { planning: "Planning", active: "Under way", on_hold: "On hold", done: "Finished" } as const;
export type ProjectStatus = keyof typeof PROJECT_STATUS;
export const DOC_KINDS = { quote: "Quote", invoice: "Invoice", contract: "Contract", plan: "Plan or drawing", photo: "Photo", other: "Other" } as const;
export type DocKind = keyof typeof DOC_KINDS;

type LineIn = { id: string; name: string; initialCents: number | null; actualCents: number | null };
type DocIn = { lineId: string | null; kind: string; amountCents: number | null };

export type LineSum = {
  id: string | null;
  name: string;
  initial: number | null;
  actual: number | null;
  /** how many invoices the actual figure comes from; 0 = typed in */
  invoices: number;
  quotes: number;
  /** actual minus initial, when both are known */
  over: number | null;
};

export type ProjectSum = { lines: LineSum[]; initial: number; actual: number; over: number; /** initial for lines that have no actual cost yet */ stillToCome: number };

/**
 * A line's actual cost is the total of the invoices filed on it; with none, it
 * is the figure typed in. Invoices filed on no line are gathered at the end.
 */
export function projectSum(lines: LineIn[], docs: DocIn[]): ProjectSum {
  const invoices = docs.filter((d) => d.kind === "invoice" && d.amountCents !== null);
  const out: LineSum[] = lines.map((l) => {
    const mine = invoices.filter((d) => d.lineId === l.id);
    const actual = mine.length ? mine.reduce((n, d) => n + d.amountCents!, 0) : l.actualCents;
    return {
      id: l.id,
      name: l.name,
      initial: l.initialCents,
      actual,
      invoices: mine.length,
      quotes: docs.filter((d) => d.kind === "quote" && d.lineId === l.id).length,
      over: l.initialCents !== null && actual !== null ? actual - l.initialCents : null,
    };
  });
  const known = new Set(lines.map((l) => l.id));
  const loose = invoices.filter((d) => !d.lineId || !known.has(d.lineId));
  if (loose.length) {
    out.push({ id: null, name: "Invoices not on a line", initial: null, actual: loose.reduce((n, d) => n + d.amountCents!, 0), invoices: loose.length, quotes: 0, over: null });
  }
  const initial = out.reduce((n, l) => n + (l.initial ?? 0), 0);
  const actual = out.reduce((n, l) => n + (l.actual ?? 0), 0);
  return { lines: out, initial, actual, over: actual - initial, stillToCome: out.reduce((n, l) => n + (l.actual === null ? (l.initial ?? 0) : 0), 0) };
}

const dayNum = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;

export type Span = { from: string; to: string; days: number };

/** The first and last day anything on the project falls on. Null when there are no dates at all. */
export function timelineSpan(dates: (string | null | undefined)[]): Span | null {
  const all = dates.filter((d): d is string => !!d).sort();
  if (!all.length) return null;
  return { from: all[0], to: all[all.length - 1], days: Math.max(1, dayNum(all[all.length - 1]) - dayNum(all[0]) + 1) };
}

/** Where a bar starts and how wide it is, as percentages across the timeline. */
export function bar(span: Span, start: string, end: string): { left: number; width: number } {
  const a = Math.max(0, dayNum(start) - dayNum(span.from));
  const b = Math.min(span.days, dayNum(end < start ? start : end) - dayNum(span.from) + 1);
  return { left: +((a / span.days) * 100).toFixed(2), width: +Math.max(1.5, ((b - a) / span.days) * 100).toFixed(2) };
}

/** Where a single day falls across the timeline, or null when it is outside it. */
export function marker(span: Span, day: string): number | null {
  if (day < span.from || day > span.to) return null;
  return +(((dayNum(day) - dayNum(span.from) + 0.5) / span.days) * 100).toFixed(2);
}
