import { eventsEnabled } from "@/lib/events-switch";
import { notFound } from "next/navigation";
import { PageHeader, Card } from "@/components/ui";
import { requireTab } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { schedule } from "@/lib/event-plans";
import { eventDay } from "@/lib/event-rules";
import { clockTime } from "@/lib/manual-events";
import { locationOptions } from "@/lib/queries";
import { EventForm } from "./form";

export const metadata = { title: "Manual event" };

export default async function ManualEvent({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  if (!eventsEnabled) notFound();
  const { org } = await requireTab("calendar");
  const { edit } = await searchParams;
  const data = edit ? await schedule(org.id) : null;
  const event = data?.events.find(e => e.id === edit && e.manual);
  if (edit && !event) notFound();
  const plan = event ? data?.byKey.get(event.key) : undefined;
  const rooms = await locationOptions(org.id);
  const date = event ? eventDay(event.startsAt, org.timezone) : todayIn(org.timezone);
  const back = plan ? "/events/" + plan.id : "/events";
  return <div className="mx-auto max-w-2xl">
    <PageHeader grouped title={event ? "Edit event" : "Add event"} back={{ href: back, label: "Events" }}
      subtitle="Saved in Steward only. Planning Center stays unchanged." />
    <Card className="p-4 sm:p-6">
      <EventForm id={event?.id ?? null} timezone={org.timezone} back={back} rooms={rooms.map(r => r.label)}
        initial={{
          title: event?.title ?? "", date, start: event ? clockTime(event.startsAt, org.timezone) : "",
          end: event ? clockTime(event.endsAt, org.timezone) : "", allDay: !!event?.allDay,
          overnight: !!event && !event.allDay && date !== eventDay(event.endsAt, org.timezone),
          campus: plan?.details.campus ?? "", location: event?.location ?? "", description: event?.description ?? "",
        }} />
    </Card>
  </div>;
}
