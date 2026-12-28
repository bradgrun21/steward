"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Icon } from "@/components/icon";
import { useBackLayer } from "@/components/workspace-back";
import { addDays, formatDate } from "@/lib/dates";
import type { Coordinator } from "@/lib/ops-data";
import type { Draft, Job, Operation, QueueData, Result } from "@/lib/owner-operations";
import { openOrder, resolveReply, updateOperation } from "./actions";
import { NeedsMatch, ReplyThread, when, type Resolve } from "./replies";

function nextStep(j: Job) {
  if (j.blocked) return "Check record";
  if (j.draft)
    return j.draft.state !== "review" ? "Check delivery" : j.stale ? "Review changes" : "Approve or edit";
  if (j.reply?.recover) return "Check sender";
  if (j.conversation.verified) return "Review for closure";
  if (j.conversation.unresolved) return "Still unresolved";
  if (j.reply?.unread && !j.hold) return j.advice.vendor.headline;
  if (j.changed) return "Work order updated";
  if (j.followAt) return j.waiting ? when(j.followAt) : "Follow-up due";
  if (j.hold) return j.input.approvalStatus === "pending" ? "Needs work approval" : "On hold";
  if (j.reminder && addDays(j.reminder.visit, -j.reminder.days) <= j.input.today)
    return "Check vendor reminder";
  if (j.input.dueDate && j.input.dueDate < j.input.today) return "Overdue";
  if (j.input.vendorStatus) return j.advice.vendor.headline;
  return j.advice.facilities.headline;
}
function Message({ copy }: { copy: Pick<Draft, "route" | "subject" | "text" | "additional"> }) {
  const r = copy.route;
  return (
    <div className="op-copy">
      <dl>
        <dt>From</dt>
        <dd>{r.from}</dd>
        <dt>To</dt>
        <dd>
          {[r, ...(copy.additional ?? [])].map(person => (
            <div key={person.id}><strong>{person.name}</strong> · {person.recipient}</div>
          ))}
        </dd>
        {copy.subject && (
          <>
            <dt>Subject</dt>
            <dd>{copy.subject}</dd>
          </>
        )}
      </dl>
      <p>{copy.text}</p>
    </div>
  );
}

type Apply = (command: Operation) => Promise<Result>;
function Preview({ job, d, apply, edit }: { job: Job; d: Draft; apply: Apply; edit: () => void }) {
  const [checked, setChecked] = useState(false);
  const locked = d.state !== "review";
  const count = d.additional ? d.additional.length + 1 : undefined;
  return (
    <section className="op-card op-form">
      <div className="od-kicker">
        <Icon name="safety" className="size-4" />
        {d.route.role === "vendor" ? "Vendor" : "Facilities"} · {d.route.channel === "sms" ? "Text" : "Email"}
      </div>
      <h2>{locked ? "Check delivery" : "Review before sending"}</h2>
      <Message copy={d} />
      {locked ? (
        <>
          <p className="op-warn">
            The provider may have received this message. Check delivery before contacting this person again.
            Steward will not retry.
          </p>
          <label className="op-confirm">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />I
            checked the delivery status with the provider.
          </label>
          <button
            className="od-btn"
            disabled={!checked}
            onClick={() => apply({ mode: "checked", token: d.token, checked: true })}
          >
            Clear lock without resending
          </button>
        </>
      ) : (
        <>
          {job.stale ? (
            <p className="op-warn">
              This preview expired or the details changed. Review the current work order and prepare a new
              preview.
            </p>
          ) : (
            <>
              <p className="op-hint">
                {count ? `Each of the ${count} recipients gets a separate text.` : "This sends one message."} Assignments, spending and work approval stay on the work order.
                {d.route.channel === "sms" && " The sent text appears in this client’s Messages."}
              </p>
              <label className="op-confirm">
                <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />I
                checked {count ? "all " + count + " recipients" : "the recipient"} and approve this exact message.
              </label>
              <button
                className="od-btn od-primary"
                disabled={!checked}
                onClick={() => apply({ mode: "approve", token: d.token, approved: true, count })}
              >
                Approve &amp; send {count ? count + " texts" : d.route.channel === "sms" ? "text" : "email"}
              </button>
            </>
          )}
          <div className="op-actions">
            {!count && !job.stale && !job.conversation.verified && !job.reply?.recover && (
              <button className="od-btn" onClick={edit}>
                Edit preview
              </button>
            )}
            <button className="op-link" onClick={() => apply({ mode: "discard" })}>
              Discard preview
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function Compose({ job, role, apply }: { job: Job; role: Coordinator; apply: Apply }) {
  const d = job.draft;
  const advice = job.advice[role];
  const vendor = role === "vendor";
  const routes = job.routes.filter((r) => r.role === role && r.configured);
  const incoming = vendor && job.conversation.hasContext && !job.reply?.verification;
  const originalRoute = routes.find((r) => r.id === job.reply?.routeId);
  const [to, setTo] = useState(
    d?.route.id ?? (incoming ? (originalRoute?.id ?? "") : routes.length === 1 ? routes[0].id : ""),
  );
  const offerAI = !job.conversation.hasContext && !d;
  const [subject, setSubject] = useState(
    d?.subject || "Work order #" + job.input.number + " · " + (vendor ? "Service inquiry" : "Quick update"),
  );
  const suggested = (id: string) =>
    job.conversation.contacted[role] && !job.conversation.unresolved
      ? ""
      : incoming && id && id !== originalRoute?.id
        ? job.conversation.alternate
        : advice.message;
  const [body, setBody] = useState(d?.body ?? suggested(to));
  const target = routes.find((r) => r.id === to);
  const [tailored, setTailored] = useState(false);
  const [aiError, setAIError] = useState("");
  async function tailor() {
    const result = await apply({ mode: "refine", role, stamp: job.stamp });
    setAIError(result.error ?? "");
    if (result.message) {
      setBody(result.message);
      setTailored(true);
    }
  }
  return (
    <div className="op-form">
      <div className="op-reason">
        <h3>{advice.headline}</h3>
        {!incoming && <p>{advice.reason}</p>}
        {vendor && job.matches.length > 0 && (
          <p>
            <strong>
              {job.vendor && job.input.vendorStatus !== "declined"
                ? "Assigned"
                : job.scheduledVendor && !job.vendor
                  ? "On maintenance plan"
                  : "Trade matches"}
            </strong>{" "}
            · {job.matches.join(", ")}
          </p>
        )}
      </div>
      {vendor && job.hold ? (
        <p className="op-warn">Vendor contact is paused until the work is approved and active.</p>
      ) : (
        <>
          {routes.length ? (
            <label>
              {vendor ? "Vendor" : "Facilities contact"}
              <select
                value={to}
                onChange={(e) => {
                  const id = e.target.value;
                  if (incoming) setBody(suggested(id));
                  setTo(id);
                }}
              >
                <option value="">Choose one recipient and channel</option>
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.channel === "sms"
                      ? r.recipient + " · Text · " + r.name
                      : r.name + " · Email · " + r.recipient}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="op-warn">
              {vendor
                ? "No eligible vendor contact. Check the trade, site and vendor on the work order."
                : "No eligible Facilities contact. Check the reporter and linked contacts in Inbox."}{" "}
              Sending requires a configured email or a phone with text consent.
            </p>
          )}
          {incoming && routes.length > 0 && !originalRoute && (
            <p className="op-warn">
              The original number is unavailable. Check the recipient before using this draft.
            </p>
          )}
          {target?.channel === "email" && (
            <label>
              Subject
              <input value={subject} maxLength={160} onChange={(e) => setSubject(e.target.value)} />
            </label>
          )}
          <label>
            {incoming ? "Draft reply" : "Message"}
            <textarea
              className={incoming ? "op-draft" : undefined}
              rows={6}
              value={body}
              maxLength={4000}
              onChange={(e) => {
                setBody(e.target.value);
                setTailored(false);
              }}
            />
          </label>
          <div className="op-actions">
            <button
              className="od-btn od-primary"
              disabled={!target || !body.trim() || (target.channel === "email" && !subject.trim())}
              onClick={() =>
                target &&
                apply({
                  mode: "preview",
                  role,
                  stamp: job.stamp,
                  routeId: target.id,
                  recipient: target.recipient,
                  subject,
                  body,
                })
              }
            >
              Save &amp; preview
            </button>
            {offerAI && body === advice.message && !tailored && (
              <button className="op-link" onClick={tailor}>
                Tailor with AI
              </button>
            )}
          </div>
          {aiError && (
            <p className="op-warn" role="alert">
              {aiError}
            </p>
          )}
          <p className="op-hint">
            {tailored
              ? "AI selected a follow-up question. "
              : offerAI && body === advice.message
                ? "AI can choose a question using issue categories without names or contact details. "
                : ""}
            Sending always requires a separate approval.
          </p>
        </>
      )}
    </div>
  );
}

function Review({ job, apply }: { job: Job; apply: Apply }) {
  const [editing, setEditing] = useState(false);
  const [again, setAgain] = useState(false);
  const { contacted, hasContext, verified, unresolved } = job.conversation;
  const [role, setRole] = useState<Coordinator>(
    job.draft?.route.role ??
      (job.conversation.reported && contacted.vendor && !contacted.facilities
        ? "facilities"
        : job.reply?.unread || (job.input.vendorStatus && !job.hold)
          ? "vendor"
          : "facilities"),
  );
  if (job.blocked)
    return <p role="alert">The private record couldn’t be read. Check this work order manually.</p>;
  if (job.draft && (!editing || verified || job.reply?.recover))
    return <Preview job={job} d={job.draft} apply={apply} edit={() => setEditing(true)} />;
  if (verified || job.reply?.recover) return null;
  // An older unmatched text can be attached after a more recent one was reviewed.
  // Never put one contact's suggestion in a composer addressed to the other.
  if (hasContext && job.conversation.sourceId !== job.reply?.id)
    return <p className="op-warn">Review the earlier text above before replying to the latest update.</p>;
  return (
    <section className="op-card">
      {editing ? (
        <div className="op-actions">
          <strong>Edit {role} preview</strong>
          <button className="op-link" onClick={() => setEditing(false)}>
            Cancel edit
          </button>
        </div>
      ) : (
        <div className="op-roles" aria-label="Coordinator">
          {(["facilities", "vendor"] as const).map((r) => (
            <button
              key={r}
              aria-pressed={role === r}
              onClick={() => {
                setRole(r);
                setAgain(false);
              }}
            >
              <Icon name={r === "facilities" ? "work" : "vendors"} className="size-4" />
              {r === "vendor" ? "Vendor" : "Facilities"}
            </button>
          ))}
        </div>
      )}
      {(["facilities", "vendor"] as const)
        .filter((r) => !editing || r === role)
        .map((r) => (
          <div key={r} hidden={role !== r}>
            {hasContext && contacted[r] && !unresolved && !again && !editing ? (
              <div className="op-form">
                <p>
                  You already sent a {r === "vendor" ? "contractor" : "facilities"} message after this update.
                </p>
                <button className="op-link" onClick={() => setAgain(true)}>
                  Prepare another message
                </button>
              </div>
            ) : (
              <Compose job={job} role={r} apply={apply} />
            )}
          </div>
        ))}
    </section>
  );
}

function Closeout({ job, home }: { job: Job; home: string }) {
  const c = job.conversation;
  if (!c.closeout || job.reply?.recover) return null;
  return (
    <section className="op-card op-closeout op-form" data-verified={c.verified || undefined}>
      <div className="od-kicker">Completion review</div>
      <h2>
        {c.verified
          ? "Review for closure"
          : c.unresolved
            ? "Issue still unresolved"
            : "Contractor reported completion"}
      </h2>
      <dl>
        <dt>Contractor</dt>
        <dd>{c.reported ? "Reported complete" : "Check status"}</dd>
        <dt>Facilities</dt>
        <dd>
          {c.verified
            ? "Verified"
            : c.unresolved
              ? "Unresolved"
              : c.contacted.facilities
                ? "Awaiting reply"
                : "Needs verification"}
        </dd>
        {c.fee && (
          <>
            <dt>Service call</dt>
            <dd>{c.fee}</dd>
          </>
        )}
        {c.estimate && (
          <>
            <dt>Estimate</dt>
            <dd>{c.estimate}</dd>
          </>
        )}
        <dt>Invoice</dt>
        <dd>{job.invoice ? "On file" : "None on file"}</dd>
        <dt>Work order</dt>
        <dd>{job.input.status.replaceAll("_", " ")}</dd>
      </dl>
      {c.variance && <p className="op-warn">Estimate is {c.variance}. Review the charges separately.</p>}
      {c.verified && (
        <>
          <p>
            {c.canReview ? "No further reply needed." : "Check the contractor’s status."} Review the charges
            and close the order when ready.
          </p>
          <form action={openOrder.bind(null, job.id)}>
            <button className="od-btn od-primary">
              {home === job.orgId ? "Review work order" : "Switch to " + job.org + " & review"}
            </button>
          </form>
        </>
      )}
    </section>
  );
}

function Summary({ job: j, home, resolve }: { job: Job; home: string; resolve: Resolve }) {
  const i = j.input;
  const details = (
    <div className="op-form">
      {i.description && <p className="op-description">{i.description}</p>}
      {j.lastSent?.copy && (
        <details className="op-last">
          <summary>Last sent · {when(j.lastSent.at)} ▾</summary>
          {!j.reply && <p className="op-hint">Check for a reply before following up.</p>}
          <Message copy={j.lastSent.copy} />
        </details>
      )}
      <dl>
        <dt>Location</dt>
        <dd>{i.location || "Needs location"}</dd>
        <dt>Equipment</dt>
        <dd>{i.asset || i.trade || "Unspecified"}</dd>
        {i.previousRepairs > 0 && (
          <>
            <dt>Prior repairs</dt>
            <dd>
              {i.previousRepairs}
              {i.lastRepair && " · " + formatDate(i.lastRepair)}
            </dd>
          </>
        )}
        {i.warranty && (
          <>
            <dt>Warranty</dt>
            <dd>{formatDate(i.warranty)}</dd>
          </>
        )}
        {i.dueDate && (
          <>
            <dt>Due</dt>
            <dd>{formatDate(i.dueDate)}</dd>
          </>
        )}
        {j.vendor && (
          <>
            <dt>Vendor</dt>
            <dd>
              {j.vendor}
              {i.vendorStatus && " · " + i.vendorStatus}
            </dd>
          </>
        )}
        {i.scheduledFor && (
          <>
            <dt>Visit</dt>
            <dd>{i.scheduledFor.replace("T", " ")}</dd>
          </>
        )}
        <dt>Updated</dt>
        <dd>{when(j.lastChange)}</dd>
      </dl>
      {j.reminder && (
        <p className="op-hint">
          Manual reminder from {formatDate(addDays(j.reminder.visit, -j.reminder.days))}. Automatic reminders
          are paused.
        </p>
      )}
      <form action={openOrder.bind(null, j.id)}>
        <button className="op-link">
          {home === j.orgId ? "Open work order" : "Switch to " + j.org + " & open order"} →
        </button>
      </form>
    </div>
  );
  return (
    <section className="op-card op-form">
      <div className="od-kicker">
        {j.org} · #{i.number}
      </div>
      <h2>{i.title}</h2>
      <div className="op-line">
        <span className={"op-tag " + i.priority}>{i.priority}</span>
        {i.status.replaceAll("_", " ")}
        {j.hold &&
          " · " +
            (i.approvalStatus === "pending"
              ? "Needs work approval"
              : i.approvalStatus === "rejected"
                ? "Rejected"
                : "Vendor contact paused")}
      </div>
      {j.reply ? (
        <>
          <ReplyThread key={j.reply.id} job={j} resolve={resolve} />
          <details className="op-order-details">
            <summary>Work order details</summary>
            {details}
          </details>
        </>
      ) : (
        details
      )}
    </section>
  );
}

function Follow({ job: j, apply }: { job: Job; apply: Apply }) {
  if (j.draft || j.blocked || j.reply?.unread || j.conversation.verified || j.reply?.recover) return null;
  return (
    <section className="op-card op-follow">
      <strong>
        {j.followAt ? (j.waiting ? "Check back " : "Follow-up due ") + when(j.followAt) : "Check back later"}
      </strong>
      <p className="op-hint">Moves this order to Waiting. No messages or alerts.</p>
      <div className="op-actions">
        {([15, 60, 1440] as const).map((minutes) => (
          <button
            key={minutes}
            className="od-btn"
            onClick={() => apply({ mode: "follow", minutes, stamp: j.stamp })}
          >
            {minutes === 15 ? "15 min" : minutes === 60 ? "1 hour" : "24 hours"}
          </button>
        ))}
        {j.followAt && (
          <button className="op-link" onClick={() => apply({ mode: "follow", minutes: 0, stamp: j.stamp })}>
            Clear
          </button>
        )}
      </div>
    </section>
  );
}

export function Queue({
  data,
  initialOrderId,
  inbox,
}: {
  data: QueueData;
  initialOrderId?: string;
  inbox?: boolean;
}) {
  const [view, setView] = useState<"Attention" | "Waiting" | "Activity">("Attention");
  const [org, setOrg] = useState("");
  const [selected, setSelected] = useState(initialOrderId ?? "");
  const [status, setStatus] = useState<Result>({});
  const [busy, start] = useTransition();
  const submitting = useRef(false);
  const router = useRouter();
  const job = data.jobs.find((j) => j.id === selected);
  const pendingMatch =
    job &&
    data.unmatched.some(
      (m) => m.facilities.some((c) => c.id === job.id) || m.candidates.some((c) => c.id === job.id),
    );
  const accounts = new Map(data.jobs.map((j) => [j.orgId, j.org]));
  const orders = data.jobs.filter((j) => !accounts.has(org) || j.orgId === org);
  const waiting = orders.filter((j) => j.waiting).sort((a, b) => a.followAt!.localeCompare(b.followAt!));
  const replies = orders.filter((j) => !j.waiting && j.reply?.unread);
  const attention = [...replies, ...orders.filter((j) => !j.waiting && !j.reply?.unread)];
  const visible = view === "Waiting" ? waiting : attention;
  function open(id: string) {
    setSelected(id);
    setStatus({});
    window.scrollTo({ top: 0 });
  }
  useBackLayer(!!job, () => open(""));
  useEffect(() => {
    if (job || busy) return;
    function refresh() {
      if (!document.hidden) router.refresh();
    }
    const interval = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [job, busy, router]);
  function submit(action: () => Promise<Result>, announce = true): Promise<Result> {
    return new Promise((resolve) => {
      if (submitting.current || busy) {
        resolve({});
        return;
      }
      submitting.current = true;
      setStatus({});
      start(async () => {
        let result: Result;
        try {
          result = await action();
        } catch {
          result = { error: "Connection interrupted. Refresh and check Activity before trying again." };
        }
        submitting.current = false;
        if (announce) {
          setStatus(result);
          window.scrollTo({ top: 0 });
        }
        resolve(result);
      });
    });
  }
  const apply: Apply = (command) =>
    job
      ? submit(() => updateOperation(job.id, job.revision, command), command.mode !== "refine")
      : Promise.resolve({});
  const resolve: Resolve = (id, action, order, correction) => {
    void submit(() => resolveReply(id, action, order, correction));
  };
  return (
    <div className="od op">
      <header className="od-title">
        <div>
          {job ? (
            <button className="op-link" onClick={() => open("")}>
              ← All orders
            </button>
          ) : inbox ? null : (
            <Link className="op-link" href="/organization">
              ← Organization
            </Link>
          )}
          <h1>{inbox ? "Approvals" : "Steward Operations"}</h1>
        </div>
        <button
          className="od-btn"
          disabled={busy}
          onClick={() => {
            setStatus({});
            start(() => router.refresh());
          }}
        >
          {busy ? "Updating…" : "Refresh"}
        </button>
      </header>
      <div className="op-line op-privacy">
        <Icon name="safety" className="size-4" />
        Private · All clients · Every message needs your approval
      </div>
      {status.error ? (
        <p role="alert">{status.error}</p>
      ) : (
        status.notice && (
          <p className="od-notice" role="status">
            {status.notice}
          </p>
        )
      )}
      {pendingMatch && (
        <button
          type="button"
          className="op-warn op-link"
          disabled={busy}
          onClick={() => {
            setView("Attention");
            open("");
          }}
        >
          A text may belong to this order. Review the sender and match it first →
        </button>
      )}
      {job ? (
        <fieldset disabled={busy} aria-busy={busy} className="op-detail">
          <Summary job={job} home={data.home} resolve={resolve} />
          <div className="op-review">
            <Closeout job={job} home={data.home} />
            <Review
              job={job}
              key={[job.id, job.revision, job.reply?.id, job.conversation.sourceId, job.reply?.insight.kind].join(":")}
              apply={apply}
            />
          </div>
          <Follow job={job} apply={apply} />
          {busy && (
            <div role="status" className="op-busy">
              Working…
            </div>
          )}
        </fieldset>
      ) : (
        <>
          <nav aria-label="Operations views">
            {(["Attention", "Waiting", "Activity"] as const).map((v) => (
              <button
                key={v}
                aria-pressed={view === v}
                onClick={() => {
                  setView(v);
                  setStatus({});
                }}
              >
                {v}
                {v !== "Activity" && (
                  <span>{v === "Waiting" ? waiting.length : attention.length + data.unmatched.length}</span>
                )}
              </button>
            ))}
          </nav>
          {view === "Activity" ? (
            <>
              <p className="op-hint">
                Recent private activity across all clients. Provider acceptance does not confirm receipt.
              </p>
              <div className="op-list">
                {data.activity.map((item, index) => (
                  <div className="op-event" key={item.at + ":" + index}>
                    <div className="op-line">
                      <strong>{item.note}</strong>
                      <small>{when(item.at)}</small>
                    </div>
                    <p>{item.label}</p>
                    {item.copy && (
                      <details>
                        <summary>View message</summary>
                        <Message copy={item.copy} />
                      </details>
                    )}
                  </div>
                ))}
                {!data.activity.length && (
                  <p className="op-empty">Approvals and follow-ups will appear here.</p>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="op-filters">
                {accounts.size > 1 && (
                  <select
                    aria-label="Client"
                    value={accounts.has(org) ? org : ""}
                    onChange={(e) => setOrg(e.target.value)}
                  >
                    <option value="">All clients</option>
                    {Array.from(accounts, ([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                )}
                <small>Updated {when(data.now)}</small>
              </div>
              {view === "Attention" ? (
                <>
                  {replies.length > 0 && (
                    <p role="status" className="op-line op-reply-count">
                      <Icon name="chat" className="size-4" />
                      {replies.length === 1
                        ? "1 order with a new reply"
                        : replies.length + " orders with new replies"}
                    </p>
                  )}
                  <NeedsMatch replies={data.unmatched} busy={busy} resolve={resolve} />
                </>
              ) : (
                <p className="op-hint">
                  New replies, work changes and due follow-ups return orders to Attention.
                </p>
              )}
              <div className="op-list">
                {visible.map((j) => (
                  <button
                    key={j.id}
                    className="op-row"
                    data-unread={j.reply?.unread || undefined}
                    onClick={() => open(j.id)}
                  >
                    <div>
                      <div className="od-kicker">
                        {j.org} · #{j.input.number}
                      </div>
                      <h3>{j.input.title}</h3>
                      {j.reply?.unread ? (
                        <>
                          <p className="op-new-reply">
                            {j.reply.verification ? "Facilities" : "New reply"} · {j.reply.vendor} ·{" "}
                            {when(j.reply.at)}
                          </p>
                          <p className="op-excerpt">{j.reply.body || "Photo message"}</p>
                        </>
                      ) : (
                        <p>
                          {j.input.location || "Location needed"}
                          {j.vendor && " · " + j.vendor}
                        </p>
                      )}
                    </div>
                    <div className="op-next">
                      {["urgent", "high"].includes(j.input.priority) && (
                        <span className={"op-tag " + j.input.priority}>{j.input.priority}</span>
                      )}
                      {nextStep(j)}
                    </div>
                    <Icon name="down" className="size-4 -rotate-90" />
                  </button>
                ))}
                {!visible.length && (view === "Waiting" || !data.unmatched.length) && (
                  <div className="op-empty">
                    <h3>{view === "Waiting" ? "No follow-ups pending" : "Nothing needs attention"}</h3>
                    <p>
                      {view === "Waiting"
                        ? "Set a check-in on an open work order."
                        : "Active work orders appear here for review."}
                    </p>
                  </div>
                )}
              </div>
              <p className="op-hint">
                Refreshes every minute while this list is open. Handle urgent calls directly.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
