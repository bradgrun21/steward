import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { PageHeader } from "@/components/ui";
import { ActionBadge } from "@/components/walk-item";
import { requireTab } from "@/lib/auth";
import { teamOptions } from "@/lib/queries";
import { PRIORITY_LABEL } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/dates";
import { loadWalkthrough } from "@/lib/walkthrough-data";
import { ACTIONS, ACTION_LABEL } from "@/lib/walkthroughs";

export const metadata = { title: "Walkthrough report" };

// A findings report to print or save as a PDF from the browser's print dialog.
export default async function WalkthroughReport({ params }: { params: Promise<{ id: string }> }) {
  const { org, user } = await requireTab("walkthroughs");
  const data = await loadWalkthrough(org.id, (await params).id);
  if (!data) notFound();
  const { walk, items, roomLabel, workOrder } = data;
  const team = new Map((await teamOptions(org.id)).map(u=>[u.id, u.name]));
  const counts = [
    ...ACTIONS.map((a) => ({ label: ACTION_LABEL[a], n: items.filter((i) => i.action === a).length })),
    { label: "To decide", n: items.filter((i) => !i.action).length },
  ].filter((c) => c.n);

  return (
    <>
      <PageHeader
        back={{ href: `/walkthroughs/${walk.id}`, label: "Walkthrough" }}
        title={walk.name}
        subtitle={`${org.name} · Walked ${formatDateTime(walk.createdAt, org.timezone)} · Prepared by ${user.name}`}
        action={<PrintButton />}
      />
      <p className="no-print mb-4 text-sm text-slate-500">To save this as a PDF, tap Print and choose “Save as PDF”.</p>
      <div className="mb-6 flex flex-wrap gap-x-6 gap-y-1 border-y border-slate-200 py-3 text-sm">
        <span>
          <strong className="text-lg text-slate-900">{items.length}</strong> items
        </span>
        {counts.map((c) => (
          <span key={c.label}>
            <strong className="text-lg text-slate-900">{c.n}</strong> {c.label.toLowerCase()}
          </span>
        ))}
      </div>
      <div className="space-y-5">
        {items.map((item, i) => {
          const wo = item.workOrderId ? workOrder.get(item.workOrderId) : null;
          const detail = wo ?? item;
          const owner = detail.assignedToId ? team.get(detail.assignedToId) : null;
          return (
            <div key={item.id} className="break-inside-avoid border-b border-slate-200 pb-5">
              <div className="flex items-start justify-between gap-3">
                <p className="font-semibold text-slate-900">
                  {i + 1}. {item.locationId ? (roomLabel.get(item.locationId) ?? "Room not set") : "Room not set"}
                </p>
                <ActionBadge action={item.action} />
              </div>
              {!wo && item.title && <p className="mt-1 font-medium">{item.title}</p>}
              {(wo || item.title) && <p className="mt-1 text-sm text-slate-600">
                {[PRIORITY_LABEL[detail.priority], owner, detail.category, detail.dueDate && "Due "+formatDate(detail.dueDate)].filter(Boolean).join(" · ")}
              </p>}
              {item.note && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{item.note}</p>}
              {wo && (
                <p className="mt-1 text-sm text-slate-600">
                  Work order #{wo.number}: {wo.title}
                </p>
              )}
              {item.photos.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {item.photos.map((p) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={p} src={`/files/${p}`} alt={`Item ${i + 1} photo`} className="h-44 w-44 rounded-lg border border-slate-200 object-cover" />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
