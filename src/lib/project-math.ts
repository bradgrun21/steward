// The sums behind a project: what each line was expected to cost against what
// it has cost, and where each step sits on the timeline. No database in here.

export const PROJECT_STATUS = { planning: "Planning", active: "Under way", on_hold: "On hold", done: "Finished" } as const;
export type ProjectStatus = keyof typeof PROJECT_STATUS;
export const DOC_KINDS = { quote: "Quote", invoice: "Invoice", contract: "Contract", plan: "Plan or drawing", photo: "Photo", other: "Other" } as const;
export type DocKind = keyof typeof DOC_KINDS;

type LineIn = { id: string; name: string; parentId?: string | null; initialCents: number | null; actualCents: number | null };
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
  /** the parts this line is broken out into */
  parts: LineSum[];
};

export type ProjectSum = { lines: LineSum[]; initial: number; actual: number; over: number; /** initial for lines that have no actual cost yet */ stillToCome: number };

const add = (list: (number | null)[]): number | null => (list.some((n) => n !== null) ? list.reduce<number>((t, n) => t + (n ?? 0), 0) : null);

/**
 * A line's actual cost is the total of the invoices filed on it; with none, it
 * is the figure typed in. A line broken out into parts takes its figures from
 * the parts (plus any invoices filed on the line itself); where no part has a
 * figure yet, the line's own is kept. Invoices filed on no line are gathered
 * at the end.
 */
export function projectSum(lines: LineIn[], docs: DocIn[]): ProjectSum {
  const invoices = docs.filter((d) => d.kind === "invoice" && d.amountCents !== null);
  const known = new Set(lines.map((l) => l.id));
  const one = (l: LineIn): LineSum => {
    const mine = invoices.filter((d) => d.lineId === l.id);
    const own = mine.length ? mine.reduce((n, d) => n + d.amountCents!, 0) : null;
    const parts = lines.filter((c) => c.parentId === l.id).map(one);
    const partInitial = add(parts.map((c) => c.initial));
    const partActual = add(parts.map((c) => c.actual));
    const initial = partInitial ?? l.initialCents;
    const actual = partActual !== null ? partActual + (own ?? 0) : (own ?? l.actualCents);
    return {
      id: l.id,
      name: l.name,
      initial,
      actual,
      invoices: mine.length + parts.reduce((n, c) => n + c.invoices, 0),
      quotes: docs.filter((d) => d.kind === "quote" && d.lineId === l.id).length + parts.reduce((n, c) => n + c.quotes, 0),
      over: initial !== null && actual !== null ? actual - initial : null,
      parts,
    };
  };
  // a part whose line has gone is shown as a line of its own
  const out: LineSum[] = lines.filter((l) => !l.parentId || !known.has(l.parentId)).map(one);
  const loose = invoices.filter((d) => !d.lineId || !known.has(d.lineId));
  if (loose.length) {
    out.push({ id: null, name: "Invoices not on a line", initial: null, actual: loose.reduce((n, d) => n + d.amountCents!, 0), invoices: loose.length, quotes: 0, over: null, parts: [] });
  }
  const initial = out.reduce((n, l) => n + (l.initial ?? 0), 0);
  const actual = out.reduce((n, l) => n + (l.actual ?? 0), 0);
  // counted part by part, so a half-billed line still shows what is left to come
  const toCome = (l: LineSum): number => (l.parts.some((c) => c.initial !== null || c.actual !== null) ? l.parts.reduce((n, c) => n + toCome(c), 0) : l.actual === null ? (l.initial ?? 0) : 0);
  return { lines: out, initial, actual, over: actual - initial, stillToCome: out.reduce((n, l) => n + toCome(l), 0) };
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
