import { eventsEnabled } from "@/lib/events-switch";
import { notFound } from "next/navigation";
import { requireTab } from "@/lib/auth";
import { schedule } from "@/lib/event-plans";
import { formatDateTime } from "@/lib/dates";
import { option } from "@/lib/event-series";
import { updateEvent } from "@/app/actions/events";
import { Editor } from "./editor";

export const metadata = { title: "Room layout" };
export default async function Room({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  if (!eventsEnabled) notFound();
  const { org } = await requireTab("calendar");
  const { id } = await params, { from } = await searchParams;
  const { events, plans, byKey, current } = await schedule(org.id);
  const saved = plans.find(p => p.id === id);
  const e = saved ? current.get(saved.key) : events.find(x => x.id === id);
  if (!e) notFound();
  const plan = byKey.get(e.key);
  const other = from ? plans.find(p => p.id === from) : undefined;
  if (from && !other?.details.layout) notFound();
  const templates = new Map<string, { id: string; label: string }>();
  for (const p of plans) {
    const l = p.details.layout;
    if (l && l.version !== plan?.details.layout?.version) templates.set(l.version, { id: p.id, label: l.name + " · " + p.title + " · " + formatDateTime(p.startsAt, org.timezone) });
  }
  const base = plan?.id ?? e.id;
  const files = (plan?.details.files ?? []).map(f => ({ ...f, source: base }));
  const floor = other?.details.layout?.floor;
  if (other && floor && !files.some(f => f.storedName === floor.storedName)) files.push({ ...floor, source: other.id });
  return <Editor key={base + from + (plan?.details.layout?.version ?? "")} action={updateEvent.bind(null, base, e.key, "layout")}
    title={e.title} when={formatDateTime(e.startsAt, org.timezone)} base={base} id={e.id} from={other?.id ?? ""}
    version={plan?.details.layout?.version ?? ""} files={files} initial={other?.details.layout ?? plan?.details.layout}
    templates={[...templates.values()]} options={events.map(x => option(x, org.timezone))} />;
}
