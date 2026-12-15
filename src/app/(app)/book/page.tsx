import Link from "next/link";
import { LocationOptions } from "@/components/location-options";
import { Card, Empty, Field, PageHeader, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { BOOK_KINDS, bookKind, dueState, summary } from "@/lib/book";
import { listBook } from "@/lib/book-queries";
import { formatDate, todayIn } from "@/lib/dates";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Building book" };

const DUE_CLASS = { overdue: "bg-red-100 text-red-900", soon: "bg-amber-100 text-amber-900", ok: "bg-emerald-50 text-emerald-800" } as const;

export default async function BookPage({ searchParams }: { searchParams: Promise<{ kind?: string; at?: string; q?: string; due?: string }> }) {
  const { org } = await requireTab("assets");
  const sp = await searchParams;
  const today = todayIn(org.timezone);
  const [all, locs] = await Promise.all([listBook(org.id), locationOptions(org.id)]);
  const kind = bookKind(sp.kind);
  const at = locs.find((l) => l.id === sp.at);
  const q = (sp.q ?? "").trim().toLowerCase();
  const due = sp.due === "1";
  const label = new Map(locs.map((l) => [l.id, l.label]));
  // choosing a building covers its rooms
  const inPlace = (id: string | null) => !at || id === at.id || locs.find((l) => l.id === id)?.parentId === at.id;
  const words = q.split(/\s+/).filter(Boolean);
  const shown = all
    .filter((i) => (!kind || i.kind === kind.id) && inPlace(i.locationId))
    .filter((i) => !due || ["overdue", "soon"].includes(dueState(i.dueDate, today) ?? ""))
    .filter((i) => {
      const hay = `${i.title} ${Object.values(i.details).join(" ")} ${i.notes ?? ""} ${label.get(i.locationId ?? "") ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => (label.get(a.locationId ?? "") ?? "~").localeCompare(label.get(b.locationId ?? "") ?? "~", undefined, { numeric: true }) || a.title.localeCompare(b.title, undefined, { numeric: true }));
  const count = (id: string) => all.filter((i) => i.kind === id && inPlace(i.locationId)).length;
  const needs = all.filter((i) => ["overdue", "soon"].includes(dueState(i.dueDate, today) ?? "")).length;
  const link = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ kind: sp.kind, at: sp.at, q: sp.q, due: sp.due, ...patch })) if (v) p.set(k, v);
    return `/book${p.size ? `?${p}` : ""}`;
  };
  const pill = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-semibold ${on ? "bg-brand text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`;
  const groups = (kind ? [kind] : BOOK_KINDS).map((k) => ({ k, items: shown.filter((i) => i.kind === k.id) })).filter((g) => g.items.length > 0);

  return (
    <>
      <PageHeader
        title="Building book"
        subtitle="The things you only need to know once in a while: extinguisher tags, inspection stickers, paint colours, lamp types, shutoff valves and how to get on the roof."
        action={
          <Link href={`/book/new${kind ? `?kind=${kind.id}${at ? `&at=${at.id}` : ""}` : at ? `?at=${at.id}` : ""}`} className={buttonClass}>
            Add to the book
          </Link>
        }
      />
      {needs > 0 && !due && (
        <Link href={link({ due: "1" })} data-book-due className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950 hover:bg-amber-100">
          <span>
            {needs} tag{needs === 1 ? "" : "s"} or certificate{needs === 1 ? "" : "s"} {needs === 1 ? "is" : "are"} overdue or due in the next 30 days.
          </span>
          <span aria-hidden>→</span>
        </Link>
      )}
      <div className="mb-3 flex flex-wrap gap-2" data-book-kinds>
        <Link href={link({ kind: undefined })} className={pill(!kind)}>
          All · {all.filter((i) => inPlace(i.locationId)).length}
        </Link>
        {BOOK_KINDS.map((k) => (
          <Link key={k.id} href={link({ kind: k.id })} className={pill(kind?.id === k.id)}>
            {k.plural} · {count(k.id)}
          </Link>
        ))}
      </div>
      <form key={JSON.stringify(sp)} className="mb-4 grid gap-3 sm:grid-cols-[1.4fr_1fr_auto] sm:items-end" role="search" data-book-filters>
        {kind && <input type="hidden" name="kind" value={kind.id} />}
        <Field label="Search">
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Colour code, lamp type, room…" className={inputClass} />
        </Field>
        <Field label="Location">
          <select name="at" defaultValue={at?.id ?? ""} className={inputClass}>
            <option value="">Everywhere</option>
            <LocationOptions locations={locs} />
          </select>
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="due" value="1" defaultChecked={due} className="h-4 w-4 rounded border-slate-300" />
            Due or overdue only
          </label>
          <button type="submit" className={secondaryButtonClass}>Show</button>
          {(q || at || due) && (
            <Link href={link({ q: undefined, at: undefined, due: undefined })} className="text-sm font-medium text-brand hover:underline">
              Clear
            </Link>
          )}
        </div>
      </form>

      {all.length === 0 ? (
        <Empty title="Nothing in the book yet">Walk a building with your phone: photograph an extinguisher tag, a paint can or a shutoff valve and it&apos;s filed here.</Empty>
      ) : groups.length === 0 ? (
        <Empty title="Nothing matches">Try a different search, or clear the filters.</Empty>
      ) : (
        <div className="space-y-6">
          {groups.map(({ k, items }) => (
            <section key={k.id} data-book-group={k.id}>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
                {k.plural} · {items.length}
              </h2>
              <Card className="divide-y divide-slate-100 overflow-hidden">
                {items.map((i) => {
                  const state = dueState(i.dueDate, today);
                  return (
                    <Link key={i.id} href={`/book/${i.id}`} data-book-item className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                      {i.photos[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={`/files/${i.photos[0]}`} alt="" className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover" />
                      ) : (
                        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-slate-100 text-xs text-slate-400">No photo</span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-slate-900">{i.title}</span>
                        <span className="block truncate text-sm text-slate-500">{[label.get(i.locationId ?? "") ?? "No location set", summary(k, i.details)].filter(Boolean).join(" · ")}</span>
                      </span>
                      {state && (
                        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${DUE_CLASS[state]}`}>
                          {state === "overdue" ? "Overdue · " : state === "soon" ? "Due " : "Due "}
                          {formatDate(i.dueDate!)}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </Card>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
