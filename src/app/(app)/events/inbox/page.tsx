import { eventsEnabled } from "@/lib/events-switch";
import { notFound } from "next/navigation";
import {option} from "@/lib/event-series";
import Link from "next/link";
import { and, eq, asc } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { getDb, schema } from "@/db";
import { eventsAddress } from "@/lib/inbound";
import { suggest } from "@/lib/asana-match";
import { schedule } from "@/lib/event-plans";
import { formatDateTime } from "@/lib/dates";
import { reviewMail } from "@/app/actions/event-mail";
import { ActionForm, Submit } from "@/components/action-form";
import { Field, inputClass, Card } from "@/components/ui";
import { Picker } from "../asana/picker";

export const metadata = { title: "Event inbox" };
export default async function Inbox() {
  if (!eventsEnabled) notFound();
  const { org, home } = await requireAdmin();
  if (home) return <p>Open the inbox from a local administrator account.</p>;
  const db = await getDb(), m = schema.eventMessages;
  const [address, rows, { events, plans, current }] = await Promise.all([
    eventsAddress(org),
    db.select().from(m).where(and(eq(m.orgId, org.id), eq(m.state, "review"))).orderBy(asc(m.createdAt)).limit(50),
    schedule(org.id, db)
  ]);
  const fmt = (date: Date) => formatDateTime(date, org.timezone);
  const options = events.map(e=>option(e,org.timezone));
  return <div className="mx-auto max-w-2xl space-y-4">
    <Link className="st-link" href="/events">‹ Events</Link>
    <header className="st-group-header"><h1>Event inbox</h1>
      <p className="mt-2 text-sm">Forward setup emails here. Only admins see these until you share an edited note.</p>
      {address ? <a href={"mailto:" + address} className="st-link block wrap-anywhere py-2">{address}</a> : <p>Incoming email isn’t configured.</p>}
      <p className="text-sm">Email text only, up to 12,000 characters. Upload diagrams on the event.</p>
    </header>
    {!rows.length && <Card className="p-5">No emails or staff replies waiting for review.</Card>}
    {rows.map(row => {
      const plan = plans.find(p => p.id === row.planId);
      const best = plan ? current.get(plan.key) : suggest({ title: row.subject, notes: row.body, due: row.subject.match(/\d{4}-\d\d-\d\d/)?.[0] ?? null, projects: [], assignee: "", completed: false }, events, org.timezone)?.event;
      return <details key={row.id} className="st-branch">
        <summary className="cursor-pointer p-4 wrap-anywhere"><b>{row.subject}</b><p className="text-sm">{row.sender} · {fmt(row.createdAt)}</p></summary>
        <div className="space-y-3 p-4">
          <ActionForm action={reviewMail.bind(null, row.id)} className="space-y-3">
            <Field label="Share only what Facilities needs"><textarea required name="text" className={inputClass} rows={7} defaultValue={row.body} maxLength={12000} /></Field>
            <p className="text-sm">{best ? "Suggested · " + best.title + " · " + fmt(best.startsAt) : "Choose the right occurrence."}</p>
            <Picker initial={best?.id ?? ""} options={options} />
            <Submit confirm="Share this edited note with the event team?">Link to event</Submit>
          </ActionForm>
          <ActionForm action={reviewMail.bind(null, row.id)}><Submit name="op" value="dismiss" variant="link-danger" confirm="Discard this message?">Dismiss</Submit></ActionForm>
        </div>
      </details>;
    })}
    {rows.length === 50 && <p>Showing the oldest 50. Review these to see more.</p>}
  </div>;
}
