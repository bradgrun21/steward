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
import { WorkStation } from "@/components/work-walk/station";
import { getWalkDraftScope } from "@/lib/walk-draft-access";
import { likelyDuplicate } from "@/lib/triage-rules";
import { titleFrom } from "@/lib/walkthroughs";
import { loadWalkthrough, openWalkJobs } from "@/lib/walkthrough-data";
import { ACTIONS, ACTION_LABEL } from "@/lib/walkthroughs";
import { tradesFor } from "@/lib/constants";

export const metadata = { title: "Walkthrough" };

export default async function WalkthroughPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ mode?: string }>;
}) {
  const session = await requireTab("walkthroughs");
  const { org, hidden } = session;
  const data = await loadWalkthrough(org.id, (await params).id);
  if (!data) notFound();
  const { walk, items, rooms, roomLabel, workOrder, visits, maps } = data;
  const modern = walk.kind === "quick" && !hidden.includes("work-orders") && !session.home;
  const quick = modern && (await searchParams).mode !== "classic";
  const [team, ai, jobs] = await Promise.all([
    teamOptions(org.id),
    quick ? getWalkDraftScope(session, walk.siteId) : null,
    quick && items.some(i=>!i.action) ? openWalkJobs(org.id) : [],
  ]);
  const options = rooms.filter(r=>!walk.siteId || r.id===walk.siteId || r.parentId===walk.siteId);
  const plans = hidden.includes("map") ? [] : maps.filter(m=>!walk.siteId || !m.locationId || m.locationId===walk.siteId);
  const trades = tradesFor(org);
  const numbered = items.map((item, i) => ({ item, number: i + 1 }));
  const todo = numbered.filter((x) => !x.item.action);
  const decided = numbered.filter((x) => x.item.action);
  const last = items[items.length - 1];
  const summary = ACTIONS.map((a) => ({ a, n: items.filter((i) => i.action === a).length })).filter((x) => x.n);
  const card = (x: (typeof numbered)[number]) => (
    <WalkItem trades={trades}
      key={x.item.id}
      item={x.item}
      number={x.number}
      room={x.item.locationId ? roomLabel.get(x.item.locationId) : undefined}
      rooms={options}
      team={team}
      visits={visits}
      maps={plans}
      workOrder={x.item.workOrderId ? workOrder.get(x.item.workOrderId) : null}
    />
  );

  const history = <>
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
  </>;
  const quickRooms = options.map(r=>({id:r.id, label:walk.siteId ? r.name : r.label}));
  const findings = todo.map(({item,number})=>{
    const match = likelyDuplicate([item.title,item.note].filter(Boolean).join(" "),item.locationId,jobs);
    return {
      position:number, photos:item.photos, flags:item.draftFlags,
      duplicate:match ? {id:match.id, number:match.number, title:match.title} : null,
      draft:{
        id:item.id, title:item.title || titleFrom(item.note,""), note:item.note || "", priority:item.priority,
        locationId:options.some(r=>r.id===item.locationId) ? item.locationId : null,
        assignedToId:team.some(u=>u.id===item.assignedToId) ? item.assignedToId : null,
        category:item.category && trades.includes(item.category) ? item.category : null, dueDate:item.dueDate,
      },
    };
  });
  if (quick) return <>
    <div className="mx-auto mb-4 max-w-2xl">
      <div className="mb-2 flex items-center justify-between text-sm font-medium text-brand">
        <Link href="/walkthroughs">‹ Walkthroughs</Link>
        {!!items.length && <Link href={`/walkthroughs/${walk.id}/report`}>Report</Link>}
      </div>
      <h1 className="break-words text-xl font-bold tracking-tight">{walk.name}</h1>
      <p className="mt-1 text-sm text-slate-600">{[walk.siteId && roomLabel.get(walk.siteId), ai ? "AI drafting available" : "Manual capture"].filter(Boolean).join(" · ")}</p>
    </div>
    <WorkStation key={walk.id} walkthroughId={walk.id} ai={!!ai} rooms={quickRooms}
      defaultRoom={quickRooms.find(r=>r.id===last?.locationId)?.id || ""}
      items={findings} team={team} trades={trades} finished={walk.status==="finished"}
      maps={plans.map(m=>({id:m.id,name:[m.name,m.floor].filter(Boolean).join(" · "),image:m.image}))}>
      {history}
    </WorkStation>
  </>;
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
      {modern && <Link className={secondaryButtonClass+" mb-4"} href={"/walkthroughs/"+walk.id}>Back to capture &amp; review</Link>}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-1">
          <Card className="p-4 lg:sticky lg:top-6">
            <h2 className="mb-3 font-semibold text-slate-900">Add an item</h2>
            {/* the room stays on whatever was used last, so you only change it when you move */}
            <WalkCapture walkthroughId={walk.id} rooms={options} defaultRoom={options.find(r=>r.id===last?.locationId)?.id ?? ""} />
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
          {history}
        </div>
      </div>
    </>
  );
}
