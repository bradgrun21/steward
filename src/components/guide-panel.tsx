import Link from "next/link";
import { getDb } from "@/db";
import { guideTargets, listGuides } from "@/lib/guide-data";
import { guideHref, guideMatches, type GuideTarget } from "@/lib/guides";
import type { verifiedInventory } from "@/lib/inventory-data";
import { Icon } from "./icon";

type Props = Pick<GuideTarget, "type" | "id"> & {
  scope: NonNullable<Awaited<ReturnType<typeof verifiedInventory>>>;
  unassigned?: boolean;
};

export async function GuidePanel({ scope, type, id, unassigned }: Props) {
  if (type === "asset" && unassigned) {
    return (
      <Link href={`/assets/${id}/edit`} className="no-print flex items-center gap-3 rounded-2xl bg-brand-soft p-4 text-sm text-brand hover:underline">
        <Icon name="buildings" />
        <strong>Assign a location to teach Steward about this equipment</strong>
        <Icon name="down" className="ml-auto size-4 -rotate-90" />
      </Link>
    );
  }
  const db = await getDb();
  const targets = await guideTargets(db, scope);
  const here = targets.find(t => t.type === type && t.id === id);
  if (!here) return null;

  const rows = await listGuides(db, scope, targets.filter(t => guideMatches(t, here)));
  const exact = (t: GuideTarget) => t.type === type && t.id === id;
  const approved = rows.filter(g => g.state === "approved")
    .sort((a, b) => Number(exact(b.target)) - Number(exact(a.target)));
  const pending = rows.filter(g => g.state === "pending");
  const href = guideHref(here);
  return (
    <section aria-label="Guides" className="no-print overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-brand-soft px-3 py-2 sm:px-4">
        <h2>
          <Link href={href} prefetch={false} className="flex min-h-11 items-center gap-2 font-semibold text-brand-dark hover:underline">
            Guides
            {approved.length > 0 && <span className="rounded-full bg-white px-2 text-sm">{approved.length}</span>}
            <Icon name="down" className="size-4 -rotate-90" />
          </Link>
        </h2>
        <Link href={href + "&teach=1"} prefetch={false}
          className="flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-3 text-sm font-semibold text-white hover:bg-brand-dark">
          <Icon name="plus" className="size-4" /> Teach Steward
        </Link>
      </div>
      <div className="divide-y divide-slate-100 px-4 text-sm">
        {!rows.length && <p className="py-3 text-slate-600">Add a procedure or troubleshooting steps for your team.</p>}
        {approved.slice(0, 2).map(({ id: guideId, draft, target }) => (
          <Link key={guideId} href={"/guides?guide=" + guideId} prefetch={false}
            className="flex min-h-12 items-center gap-3 py-2 hover:text-brand">
            <Icon name={draft.kind === "procedure" ? "list" : "upkeep"} className="size-5 text-brand" />
            <div className="min-w-0">
              <p className="break-words font-semibold">{draft.title}</p>
              <p className="break-words text-slate-600">
                {draft.kind === "procedure" ? "Procedure" : "Troubleshooting"}
                {!exact(target) && " · " + target.name}
              </p>
            </div>
            <Icon name="down" className="ml-auto size-4 -rotate-90 text-slate-500" />
          </Link>
        ))}
        {approved.length > 2 && (
          <Link href={href} prefetch={false} className="st-link flex min-h-11 items-center">
            View all {approved.length} guides
          </Link>
        )}
        {pending.length > 0 && (
          <Link href={pending.length === 1 ? "/guides?guide=" + pending[0].id : href + "&review=1"} prefetch={false}
            className="flex min-h-11 items-center gap-2 font-medium text-amber-900 hover:underline">
            <Icon name="clock" className="size-4" /> {pending.length} awaiting review
          </Link>
        )}
      </div>
    </section>
  );
}
