import { eventsEnabled } from "@/lib/events-switch";
import { notFound } from "next/navigation";
import { RecurringReviews } from "./recurring";
import { reviewChoices } from "@/lib/asana-series";
import { option } from "@/lib/event-series";
import { updateEvent } from "@/app/actions/events";
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import type { ReactNode } from "react";
import { requireAdmin } from "@/lib/auth";
import { schema, getDb } from "@/db";
import { connection, source, matchCalendar } from "@/lib/asana-sync";
import { suggest } from "@/lib/asana-match";
import { asanaAction } from "@/app/actions/asana";
import { ActionForm, Submit } from "@/components/action-form";
import { GroupSummary } from "@/components/nested-list";
import { Field, inputClass, Card } from "@/components/ui";
import { formatDateTime, formatDate } from "@/lib/dates";
import { Inbox, People } from "./inbox";
import { Review } from "./review";
import { teamOptions, locationOptions } from "@/lib/queries";
import { todayIn } from "@/lib/dates";
import { classify, peopleRules, destination, labels } from "@/lib/asana-routing";
import { version } from "@/lib/asana-review";

export const metadata = { title: "Asana inbox" };
const base = "/events/asana";
const { asanaItems: items, eventTasks: tasks, eventPlans: plans } = schema;

function connect(replace = false) {
  return (
    <ActionForm action={asanaAction.bind(null, "connect")} className="space-y-4">
      <p className="text-sm">
        Create a personal access token in the{" "}
        <a href="https://app.asana.com/0/my-apps" target="_blank" rel="noreferrer" className="st-link">
          Asana developer console ↗
        </a>
        . It carries your account permissions. Steward stores it encrypted and starts in read-only mode.
      </p>
      <Field label="Asana personal access token">
        <input className={inputClass} name="token" type="password" autoComplete="new-password" required />
      </Field>
      <Field label="Workspace ID" hint="Only needed if you belong to multiple workspaces.">
        <input name="workspace" inputMode="numeric" className={inputClass} />
      </Field>
      <Submit
        confirm={
          replace
            ? "Replace the connection? Linked tasks stay. Unlinked imports and rules will be cleared."
            : undefined
        }
      >
        {replace ? "Switch account" : "Connect Asana"}
      </Submit>
    </ActionForm>
  );
}

export default async function AsanaPage({
  searchParams,
}: {
  searchParams: Promise<{ item?: string; event?: string; view?: string }>;
}) {
  if (!eventsEnabled) notFound();
  const { org, user, home } = await requireAdmin();
  const db = await getDb();
  const c = await connection(db, org.id);
  const sp = await searchParams;
  const back = (
    <Link href="/events" className="st-link mb-3 inline-block">
      ‹ Events
    </Link>
  );
  if (home || (c && c.owner !== user.id))
    return (
      <>
        {back}
        <Card className="p-5">
          Only the administrator who connects Asana can use this private inbox in their own organization.
        </Card>
      </>
    );
  if (!c)
    return (
      <div className="mx-auto max-w-xl">
        {back}
        <header className="st-group-header">
          <h1>Connect Asana</h1>
          <p>Choose what comes into Steward after connecting.</p>
        </header>
        <Card className="p-5">{connect()}</Card>
      </div>
    );
  const { revision } = c;
  const records = await db
    .select({
      approval: items.approval,
      refreshed: items.refreshed,
      category: tasks.category,
      id: items.id,
      taskId: items.taskId,
      data: items.data,
      dismissed: items.dismissed,
      gid: items.gid,
      plan: plans.id,
      planTitle: plans.title,
      done: tasks.done,
      teardown: tasks.teardown,
      key: plans.key,
    })
    .from(items)
    .leftJoin(tasks, and(eq(tasks.orgId, org.id), eq(tasks.id, items.taskId)))
    .leftJoin(plans, and(eq(plans.orgId, org.id), eq(plans.id, tasks.planId)))
    .where(source(c))
    .orderBy(desc(items.refreshed));
  const item = records.find((r) => r.id === sp.item);
  const pending = records.filter((r) => !r.dismissed && !r.taskId && !r.approval);
  const target = sp.event ? "&event=" + encodeURIComponent(sp.event) : "";
  function form(op: string, children: ReactNode) {
    return (
      <ActionForm action={asanaAction.bind(null, op)} className="space-y-3">
        <input type="hidden" name="revision" value={revision} />
        {item && <input name="item" type="hidden" value={item.id} />}
        {children}
      </ActionForm>
    );
  }
  if (item) {
    const all = await matchCalendar(db, org.id);
    const match = suggest(item.data, all, org.timezone);
    const active = all.find((e) => e.key === item.key);
    const requested = all.find((e) => e.id === sp.event);
    const chosen = requested ?? active ?? match?.event;
    const [team, rooms] = await Promise.all([teamOptions(org.id), locationOptions(org.id)]);
    const kind = chosen ? "event" : classify(item.data.title);
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Link href={base} className="st-link">
          ‹ Asana inbox
        </Link>
        <header className="st-group-header">
          <h1>{item.data.title}</h1>
          <p>
            {[
              item.data.assignee,
              ...item.data.projects,
              item.data.due && formatDate(item.data.due),
              item.data.completed ? "Complete in Asana" : "Open in Asana",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </header>
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a
              className="st-link"
              href={"https://app.asana.com/1/" + c.workspace + "/task/" + item.gid}
              target="_blank"
              rel="noreferrer"
            >
              Open in Asana ↗
            </a>
            {form("refresh", <Submit variant="secondary">Refresh task & comments</Submit>)}
          </div>
          <p className="whitespace-pre-wrap wrap-anywhere text-sm">{item.data.notes || "No task description."}</p>
          {item.data.comments?.map((s, i) => (
            <div key={i} className="border-t border-slate-100 pt-2 text-sm wrap-anywhere">
              <b>{s.by}</b>
              <p className="whitespace-pre-wrap">{s.text}</p>
              {active && item.plan && (
                <ActionForm action={updateEvent.bind(null, item.plan, active.key, "note")}>
                  <input type="hidden" name="text" value={"Asana · " + s.by + " · " + s.text} />
                  <Submit
                    variant="secondary"
                    confirm="Share this comment in the event notes and make it available for the AI brief?"
                  >
                    Share on event
                  </Submit>
                </ActionForm>
              )}
            </div>
          ))}
          {item.plan && (
            <Link className="block st-link" href={"/events/" + item.plan}>
              {item.approval?.autoLinked ? "Automatically linked to" : "Linked to"} {active?.title ?? item.planTitle} ›
            </Link>
          )}
        </Card>
        <Card className="space-y-3 p-4">
          {item.approval && !item.taskId ? (
            item.approval.kind === "event" ? (
              <p>Previously approved event task removed.</p>
            ) : (
              <Link href={destination(item.approval.kind, item.approval.id)} className="st-link">
                Open {labels[item.approval.kind]} · {item.approval.title} ›
              </Link>
            )
          ) : item.dismissed && !item.taskId ? (
            form("restore", <Submit>Return to inbox</Submit>)
          ) : (
            <>
              <h2 className="font-semibold">
                {item.taskId ? "Change event or task type" : "Review before adding to Steward"}
              </h2>
              {form(
                "approve",
                <Review
                  key={version(item.data)}
                  initial={{ kind: item.taskId ? "event" : kind, title: item.data.title, notes: item.data.notes }}
                  stamp={version(item.data)}
                  item={item.id}
                  ai={!!process.env.ANTHROPIC_API_KEY}
                  due={item.data.due}
                  options={all.map((e) => option(e, org.timezone))}
                  event={chosen?.id ?? ""}
                  category={item.category}
                  after={item.teardown ?? /tear\s*down|reset|clean\s*up|lock up/i.test(item.data.title)}
                  linked={item.taskId}
                  team={team}
                  rooms={rooms}
                />,
              )}
              {!item.taskId && form("dismiss", <Submit variant="secondary">Dismiss from inbox</Submit>)}
            </>
          )}
        </Card>
        {item.taskId && c.rules.write && (
          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">Update Asana as {c.account}</h2>
            {item.done !== item.data.completed &&
              form(
                "status",
                <Submit
                  name="status"
                  value={item.done ? "complete" : "reopen"}
                  confirm="Update the original Asana task now?"
                >
                  {item.done ? "Complete in Asana" : "Reopen in Asana"}
                </Submit>,
              )}
            {form(
              "comment",
              <>
                <textarea
                  className={inputClass}
                  name="comment"
                  maxLength={3000}
                  required
                  placeholder="Comment visible to Asana collaborators"
                  aria-label="Asana comment"
                />
                <Submit confirm="Post this comment to Asana collaborators?">Post to Asana</Submit>
              </>,
            )}
          </Card>
        )}
      </div>
    );
  }
  const reviews=pending.filter(r=>r.data.recurringReview&&r.refreshed.getTime()===c.lastSync?.getTime());
  const available=await reviewChoices(db,org.id,reviews.flatMap(r=>r.data.recurringReview!.expected.map(e=>e.source)));
  const legacy=/[0-9]+ recurring Asana tasks? needs? review\. Check dates, campuses and duplicate links in the inbox\./;
  const warning=c.warning?.replace(legacy,"").trim();
  const choices = sp.event ? await matchCalendar(db, org.id) : [];
  const intended = choices.find((e) => e.id === sp.event);
  const view = sp.view === "linked" ? "linked" : sp.view === "dismissed" ? "dismissed" : "incoming";
  const list =
    view === "incoming"
      ? pending
      : records.filter((r) =>
          view === "linked" ? r.taskId || r.approval : r.dismissed && !r.taskId && !r.approval,
        );
  return (
    <>
      {back}
      <header className="st-group-header">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1>Asana inbox</h1>
          {form("sync", <Submit>Sync now</Submit>)}
        </div>
        <p className="mt-2 text-sm">
          {c.account} · {c.workspaceName} · {c.rules.write ? "Write controls enabled" : "Read only"}
        </p>
        <p className="text-sm">
          {c.lastSync
            ? "Last check " + formatDateTime(c.lastSync, org.timezone)
            : "Choose import rules or paste a task link below."}
        </p>
      </header>
      <RecurringReviews rows={reviews} choices={available} workspace={c.workspace} revision={revision} zone={org.timezone}/>
      {c.warning&&legacy.test(c.warning)&&!reviews.length&&<div className="mb-4 rounded-xl bg-amber-50 p-4">
        <p className="mb-2">The last sync counted recurring tasks without saving their details.</p>
        {form("sync",<Submit variant="secondary">Sync to identify tasks</Submit>)}
      </div>}
      {warning && (
        <p role="alert" className="mb-3 rounded-xl bg-amber-50 p-3">
          {warning}
        </p>
      )}
      <div className="st-tree mb-4">
        <details className="st-branch" open={!c.lastSync}>
          <GroupSummary
            icon="work"
            title="Import rules"
            summary="Check every 10 minutes · Only you see unlinked tasks"
          />
          <div className="st-contents p-4">
            {form(
              "rules",
              <>
                <Field label="Facilities project link or ID" hint="Leave blank to skip project imports.">
                  <input name="project" defaultValue={c.rules.project} className={inputClass} />
                </Field>
                <People key={revision} {...peopleRules(c.rules, c.actor)} />
                <p className="text-sm text-teal-800">New tasks stay private unless they match a recurring assignment you approved.</p>
                <label className="block text-sm">
                  <input name="write" type="checkbox" defaultChecked={c.rules.write} /> Allow me to confirm
                  individual status updates and comments back to Asana
                </label>
                <p className="text-xs text-slate-600">
                  Rules add open tasks. Narrowing a rule keeps earlier imports. Linked tasks refresh even when no
                  rule applies.
                </p>
                <Submit>Save & sync</Submit>
              </>,
            )}
          </div>
        </details>
        <details className="st-branch">
          <GroupSummary icon="vendors" title="Connection" summary="Switch accounts or disconnect" />
          <div className="st-contents space-y-4 p-4">
            {connect(true)}
            {form(
              "disconnect",
              <Submit
                variant="link-danger"
                confirm="Stop syncing and clear unlinked imports? Linked records stay in Steward."
              >
                Disconnect Asana
              </Submit>,
            )}
          </div>
        </details>
      </div>
      {intended && (
        <p className="mb-3 text-sm">
          Linking to <strong>{intended.title}</strong> · {formatDateTime(intended.startsAt, org.timezone)}
        </p>
      )}
      <div className="mb-4">
        {form(
          "import",
          <>
            <input type="hidden" name="event" value={sp.event ?? ""} />
            <div className="flex gap-2">
              <input
                className={inputClass + " min-w-0"}
                name="url"
                placeholder="Paste an Asana task link"
                aria-label="Asana task link"
                required
              />
              <Submit>Preview</Submit>
            </div>
          </>,
        )}
      </div>
      <nav className="mb-3 flex flex-wrap gap-3 text-sm">
        {["incoming", "linked", "dismissed"].map((v) => (
          <Link
            key={v}
            className={"capitalize " + (view === v ? "font-bold text-brand underline" : "st-link")}
            href={base + "?view=" + v + target}
          >
            {v}
            {v === "incoming" ? " · " + pending.length : ""}
          </Link>
        ))}
      </nav>
      <Inbox
        key={view}
        today={todayIn(org.timezone)}
        target={target}
        incoming={view === "incoming"}
        rows={list.map((r) => ({
          id: r.id,
          title: r.approval?.title ?? r.data.title,
          due: r.data.due,
          assignee: r.data.assignee,
          projects: r.data.projects,
          kind: r.approval?.kind ?? (r.taskId ? "event" : classify(r.data.title)),
          linked: !!(r.approval || r.taskId),
          plan: r.planTitle || "",
          different: !!r.taskId && r.done !== r.data.completed,
        }))}
      />
    </>
  );
}
