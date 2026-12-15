import Link from "next/link";
import { BookForm } from "@/components/book-form";
import { Card, PageHeader } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { BOOK_KINDS, bookKind } from "@/lib/book";
import { getBookItem } from "@/lib/book-queries";
import { listMaps } from "@/lib/maps";
import { aiConfigured } from "@/lib/nameplate";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Add to the building book" };

export default async function NewBookItem({ searchParams }: { searchParams: Promise<{ kind?: string; at?: string; saved?: string }> }) {
  const { org } = await requireTab("assets");
  const sp = await searchParams;
  const kind = bookKind(sp.kind);
  const [locs, maps, saved] = await Promise.all([locationOptions(org.id), listMaps(org.id), sp.saved ? getBookItem(org.id, sp.saved) : null]);
  const at = locs.find((l) => l.id === sp.at)?.id ?? "";

  return (
    <>
      <PageHeader title={kind ? `Add: ${kind.name.toLowerCase()}` : "Add to the building book"} subtitle={kind ? undefined : "What are you adding?"} back={kind ? { href: `/book/new${at ? `?at=${at}` : ""}`, label: "Choose something else" } : { href: "/book", label: "Building book" }} />
      {saved && (
        <p role="status" data-book-saved className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">
          Saved “{saved.title}”.{" "}
          <Link href={`/book/${saved.id}`} className="underline">
            Open it
          </Link>
        </p>
      )}
      {kind ? (
        <Card className="p-5">
          <BookForm key={saved?.id ?? "first"} kindId={kind.id} locations={locs} maps={maps.map((m) => ({ id: m.id, name: m.name, image: m.image }))} ai={aiConfigured()} at={at} />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-book-choices>
          {BOOK_KINDS.map((k) => (
            <Link key={k.id} href={`/book/new?kind=${k.id}${at ? `&at=${at}` : ""}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand hover:bg-brand-soft">
              <span className="block font-semibold text-slate-900">{k.name}</span>
              <span className="mt-1 block text-sm text-slate-500">Photograph {k.photoHint}.</span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
