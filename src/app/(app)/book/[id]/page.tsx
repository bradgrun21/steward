import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteBookItem, markInspected } from "@/app/actions/book";
import { ActionForm, Submit } from "@/components/action-form";
import { BookForm } from "@/components/book-form";
import { PinMap } from "@/components/pin-map";
import { Card, Detail, PageHeader } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { bookKind, dueState, pinCode } from "@/lib/book";
import { getBookItem } from "@/lib/book-queries";
import { formatDate, todayIn } from "@/lib/dates";
import { listMaps } from "@/lib/maps";
import { aiConfigured } from "@/lib/nameplate";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Building book" };

export default async function BookItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireTab("assets");
  const item = await getBookItem(org.id, (await params).id);
  const kind = bookKind(item?.kind);
  if (!item || !kind) notFound();
  const [locs, maps] = await Promise.all([locationOptions(org.id), listMaps(org.id)]);
  const today = todayIn(org.timezone);
  const state = dueState(item.dueDate, today);
  const place = locs.find((l) => l.id === item.locationId);
  const map = maps.find((m) => m.id === item.pinMapId);

  return (
    <>
      <PageHeader title={item.title} subtitle={[kind.name, place?.label].filter(Boolean).join(" · ")} back={{ href: `/book?kind=${kind.id}`, label: kind.plural }} />
      <div className="max-w-3xl space-y-6">
          {kind.dated && (
            <Card className="p-5">
              <div data-book-dates className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm">
                  <p className={`text-base font-semibold ${state === "overdue" ? "text-red-700" : state === "soon" ? "text-amber-800" : "text-slate-900"}`}>
                    {item.dueDate ? `${state === "overdue" ? "Overdue: was due" : kind.dated.due} ${formatDate(item.dueDate)}` : "No due date set"}
                  </p>
                  <p className="text-slate-500">{item.lastDate ? `${kind.dated.last} ${formatDate(item.lastDate)}` : "No date recorded yet"}</p>
                </div>
                <ActionForm action={markInspected.bind(null, item.id)}>
                  <Submit variant="secondary" confirm={`Record that this was done today? The next due date moves to ${kind.dated.months} months from now.`}>
                    Done today
                  </Submit>
                </ActionForm>
              </div>
            </Card>
          )}
          <Card className="p-5">
            <dl className="grid gap-3 sm:grid-cols-2" data-book-details>
              {kind.fields
                .filter((f) => item.details[f.key])
                .map((f) => (
                  <div key={f.key} className={f.long ? "sm:col-span-2" : ""}>
                    <Detail label={f.label}>
                      <span className="whitespace-pre-wrap">{item.details[f.key]}</span>
                    </Detail>
                  </div>
                ))}
              {item.notes && (
                <div className="sm:col-span-2">
                  <Detail label="Notes">
                    <span className="whitespace-pre-wrap">{item.notes}</span>
                  </Detail>
                </div>
              )}
            </dl>
            {Object.keys(item.details).length === 0 && !item.notes && <p className="text-sm text-slate-500">No details yet. Add them below.</p>}
            {item.photos.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {item.photos.map((p) => (
                  <a key={p} href={`/files/${p}`} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/files/${p}`} alt={`Photo of ${item.title}`} className="h-36 w-36 rounded-lg border border-slate-200 object-cover" />
                  </a>
                ))}
              </div>
            )}
          </Card>
          {map && item.pinX !== null && item.pinY !== null && (
            <Card className="p-5">
              <h2 className="mb-3 font-semibold text-slate-900">On the map</h2>
              <PinMap src={`/files/${map.image}`} name={map.name} pins={[{ n: 1, x: item.pinX, y: item.pinY, title: item.title, code: pinCode(kind, item.details) }]} />
              <Link href="/map?type=safety" className="mt-2 inline-block text-sm font-medium text-brand hover:underline">
                See all shutoffs and safety items
              </Link>
            </Card>
          )}
          <Card className="p-5">
            <details data-book-edit>
              <summary className="cursor-pointer font-semibold text-slate-900">Change this entry</summary>
              <div className="mt-4">
                <BookForm kindId={kind.id} item={item} locations={locs} maps={maps.map((m) => ({ id: m.id, name: m.name, image: m.image }))} ai={aiConfigured()} />
              </div>
            </details>
          </Card>
          <ActionForm action={deleteBookItem.bind(null, item.id)} className="text-right">
            <Submit variant="link-danger" confirm={`Remove “${item.title}” from the building book?`}>
              Remove from the book
            </Submit>
          </ActionForm>
      </div>
    </>
  );
}
