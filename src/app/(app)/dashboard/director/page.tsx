import { eventsEnabled } from "@/lib/events-switch";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { eventOverview } from "@/lib/event-overview";
import { roster, visibleRisks } from "@/lib/director";
import { teamAssignments } from "@/lib/my-day";
import { todayIn } from "@/lib/dates";
import { Director } from "./director";

export const metadata = { title: "Director Dashboard" };
export default async function DirectorPage() {
  const session = await requireSession();
  const { user, org, hidden, home } = session;
  if (user.role !== "admin" && !user.canDirect) redirect("/dashboard");
  const db = await getDb(),
    today = todayIn(org.timezone);
  const calendar = eventsEnabled && !hidden.includes("calendar");
  const [people, items, overview] = await Promise.all([
    roster(db, org.id),
    teamAssignments(db, session, today, new Date()),
    calendar ? eventOverview(session) : null,
  ]);
  const risks = visibleRisks(overview?.rows ?? [], today).map(
    ({ id, title, campus, day, time, status, detail, percent }) => ({
      id,
      title,
      campus,
      day,
      time,
      status,
      detail,
      percent,
    }),
  );
  return (
    <Director
      people={people}
      jobs={items}
      today={today}
      risks={risks}
      calendar={calendar}
      work={!hidden.includes("work-orders")}
      admin={user.role === "admin"}
      readOnly={!!home}
      stale={calendar && !!org.cleaning?.syncError}
    />
  );
}
