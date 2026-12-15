import Link from "next/link";
import { notFound } from "next/navigation";
import { setWalkthroughStatus } from "@/app/actions/walkthroughs";
import { ActionForm, Submit } from "@/components/action-form";
import { Card, PageHeader, secondaryButtonClass } from "@/components/ui";
import { WalkCapture } from "@/components/walk-capture";
import { WalkItem } from "@/components/walk-item";
import { requireTab } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { teamOptions } from "@/lib/queries";
import { loadWalkthrough } from "@/lib/walkthrough-data";
import { ACTIONS, ACTION_LABEL } from "@/lib/walkthroughs";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Walkthrough" };

export default async function WalkthroughPage({ params }: { params: Promise<{ id: string }> }) {
  const { org } = await requireTab("walkthroughs");
  const data = await loadWalkthrough(org.id, (await params).id);
  if (!data) notFound();
  const { walk, items, rooms, roomLabel, workOrder, visits, maps } = data;
  const team = await teamOptions(org.id);
  const numbered = items.map((item, i) => ({ item, number: i + 1 }));
  const todo = numbered.filter((x) => !x.item.action);
  const decided = numbered.filter((x) => x.item.action);
  const last = items[items.length - 1];
  const summary = ACTIONS.map((a) => ({ a, n: items.filter((i) => i.action === a).length })).filter((x) => x.n);
  const card = (x: (typeof numbered)[number]) => (
    <WalkItem trades={tradesFor(org)}
      key={x.item.id}
      item={x.item}
      number={x.number}
      room={x.item.locationId ? roomLabel.get(x.item.locationId) : undefined}
      rooms={rooms}
      team={team}
      visits={visits}
      maps={maps}
      workOrder={x.item.workOrderId ? workOrder.get(x.item.workOrderId) : null}
    />
  );

  return (
    <>
      <PageHeader
        back={{ href: "/walkthroughs", label: "Walkthroughs" }}
        title={walk.name}
        subtitle={`Started ${formatDateTime(walk.createdAt, org.timezone)} · ${items.length} item${items.length === 1 ? "" : "s"}${
          walk.status === "finished" ? " · Finished" : ""
        }`}
        action={
          items.length > 0 && (
            <Link href={`/walkthroughs/${walk.id}/report`} className={secondaryButtonClass}>
              Report
            </Link>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-1">
          <Card className="p-4 lg:sticky lg:top-6">
            <h2 className="mb-3 font-semibold text-slate-900">Add an item</h2>
            {/* the room stays on whatever was used last, so you only change it when you move */}
            <WalkCapture walkthroughId={walk.id} rooms={rooms} defaultRoom={last?.locationId ?? ""} />
          </Card>
        </div>
        <div className="min-w-0 space-y-6 lg:col-span-2">
          {items.length === 0 && (
            <p className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
              Nothing yet. Take a photo of the first thing you see that needs attention.
            </p>
          )}
          {todo.length > 0 && (
            <section>
              <h2 className="mb-2 font-semibold text-slate-900">To decide ({todo.length})</h2>
              <div className="space-y-4">{todo.map(card)}</div>
            </section>
          )}
          {decided.length > 0 && (
            <section>
              <h2 className="mb-1 font-semibold text-slate-900">Decided ({decided.length})</h2>
              <p className="mb-2 text-sm text-slate-500">{summary.map((s) => `${s.n} ${ACTION_LABEL[s.a].toLowerCase()}`).join(" · ")}</p>
              <div className="space-y-4">{decided.map(card)}</div>
            </section>
          )}
          {items.length > 0 && (
            <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
              {walk.status === "finished" ? (
                <>
                  <p className="text-sm text-slate-600">This walkthrough is finished.</p>
                  <ActionForm action={setWalkthroughStatus.bind(null, walk.id, "open")}>
                    <Submit variant="secondary">Reopen</Submit>
                  </ActionForm>
                </>
              ) : (
                <>
                  <p className="text-sm text-slate-600">
                    {todo.length ? `${todo.length} item${todo.length === 1 ? "" : "s"} still to decide. You can finish now and decide later.` : "Every item has an action."}
                  </p>
                  <ActionForm action={setWalkthroughStatus.bind(null, walk.id, "finished")}>
                    <Submit>Finish walkthrough</Submit>
                  </ActionForm>
                </>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
