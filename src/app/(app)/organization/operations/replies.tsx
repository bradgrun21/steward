import { Fragment, useState } from "react";
import { Icon } from "@/components/icon";
import { dollars } from "@/lib/money";
import type { MatchedReply, PendingReply, ResolutionAction } from "@/lib/contractor-replies";
import type { Job } from "@/lib/owner-operations";

const clock = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Chicago",
});
export const when = (s: string | number) => clock.format(new Date(s)) + " CT";

export type Resolve = (id: string, action: ResolutionAction, order?: string, correction?: string) => void;

function Original({ reply }: { reply: MatchedReply | PendingReply }) {
  return (
    <div className="op-original">
      {"vendor" in reply && (
        <strong>
          {reply.verification ? "Facilities" : "Vendor"} · {reply.vendor}
        </strong>
      )}
      <div className="op-line">
        <bdi>{reply.phone}</bdi>
        <time dateTime={reply.at}>{when(reply.at)}</time>
      </div>
      {reply.body && <blockquote dir="auto">{reply.body}</blockquote>}
      {reply.photoCount > 0 && (
        <p className="op-line">
          <Icon name="camera" className="size-4" />
          {reply.photoCount} {reply.photoCount === 1 ? "photo" : "photos"}{" "}
          {"vendor" in reply ? "in Messages" : "held privately"}
        </p>
      )}
    </div>
  );
}

export function ReplyThread({ job, resolve }: { job: Job; resolve: Resolve }) {
  const [confirmRole, setConfirmRole] = useState(false);
  const { reply, previousReplies } = job;
  if (!reply) return null;
  const { insight, unread } = reply;
  const moreUnread = previousReplies.some((r) => r.unread);
  return (
    <section className="op-thread" aria-label="Work order replies">
      <div className="op-line">
        <h3>
          {reply.verification === "verified"
            ? "Facilities verified completion"
            : reply.verification === "unresolved"
              ? "Facilities reported an issue"
              : reply.recover
                ? "Check sender"
                : unread
                  ? "New contractor text"
                  : "Latest contractor text"}
        </h3>
        {!unread && (
          <span className="op-line">
            <Icon name="check" className="size-4" />
            Reviewed
          </span>
        )}
      </div>
      <Original reply={reply} />
      {previousReplies.length > 0 && (
        <details open={moreUnread}>
          <summary>Other texts ({previousReplies.length})</summary>
          {previousReplies.map((earlier) => (
            <Original key={earlier.id} reply={earlier} />
          ))}
        </details>
      )}
      {reply.recover ? (
        <div className="op-warn op-form">
          <strong>Was this the facilities reply?</strong>
          <p>
            This number also received a verification request. Only change the sender if you know who replied.
          </p>
          {confirmRole ? (
            <div className="op-actions">
              <button className="op-link" onClick={() => setConfirmRole(false)}>
                Cancel
              </button>
              <button className="od-btn" onClick={() => resolve(reply.id, "facilities", job.id)}>
                {reply.recover === "verified" ? "Confirm facilities verified" : "Confirm still unresolved"}
              </button>
            </div>
          ) : (
            <button className="od-btn" onClick={() => setConfirmRole(true)}>
              Record as facilities reply
            </button>
          )}
        </div>
      ) : reply.verification ? null : (
        <div className="op-proposal">
          <div className="op-line">
            <h3>Steward’s summary</h3>
            {reply.pending ? (
              <small>AI checking…</small>
            ) : (
              insight.source === "ai" && <small>AI-assisted</small>
            )}
          </div>
          <p>{job.conversation.sourceId === reply.id ? job.advice.vendor.reason : insight.summary}</p>
          {(insight.timing || insight.amounts.length > 0) && (
            <dl>
              {insight.timing && (
                <>
                  <dt>Time mentioned</dt>
                  <dd>{insight.timing}</dd>
                </>
              )}
              {insight.amounts.map(({ label, cents }, index) => (
                <Fragment key={index}>
                  <dt>{label}</dt>
                  <dd>{dollars(cents)}</dd>
                </Fragment>
              ))}
              {insight.amounts.length > 0 && (
                <>
                  <dt>Spending limit</dt>
                  <dd>{job.input.nte == null ? "None set" : dollars(job.input.nte * 100)}</dd>
                </>
              )}
            </dl>
          )}
          <p className="op-hint">Review against the text above. No schedule or spending changes.</p>
        </div>
      )}
      {unread && (
        <>
          <button className="od-btn" onClick={() => resolve(reply.id, "review", job.id)}>
            <Icon name="check" className="size-4" />
            Mark reviewed
          </button>
          {moreUnread && (
            <p className="op-hint">Marks all new texts on this order reviewed. No message is sent.</p>
          )}
        </>
      )}
    </section>
  );
}

function Match({ reply, resolve }: { reply: PendingReply; resolve: Resolve }) {
  const [selected, select] = useState("");
  const [confirm, setConfirm] = useState<"attach" | "dismiss" | null>(null);
  const [correction, setCorrection] = useState("");
  const choices = [
    ...reply.facilities.map((c) => ({
      ...c,
      key: "facilities:" + c.id,
      role: "facilities" as const,
      label:
        "Facilities · " +
        c.name +
        (reply.verification === "verified" ? " · Verified" : " · Issue unresolved"),
    })),
    ...reply.candidates.map((c) => ({
      ...c,
      key: "vendor:" + c.id,
      role: "attach" as const,
      label: "Contractor · " + c.vendor,
    })),
  ];
  const target = choices.find((c) => c.key === selected);
  const mismatch = target && reply.reference !== null && reply.reference !== target.number;
  return (
    <details className="op-match">
      <summary>
        <span>
          <strong>
            {reply.phone} · {when(reply.at)}
          </strong>
          <span className="op-excerpt">{reply.body || "Photo message"}</span>
        </span>
        <Icon name="down" className="size-4" />
      </summary>
      <div className="op-form">
        <Original reply={reply} />
        <p className="op-hint">{reply.reason}</p>
        {!choices.length && <p className="op-hint">No eligible work orders to attach.</p>}
        {!confirm && choices.length > 0 && (
          <fieldset className="op-candidates">
            <legend>Choose the sender and work order</legend>
            {choices.map((c) => (
              <label key={c.key} className="op-confirm">
                <input
                  type="radio"
                  name={"match-" + reply.id}
                  checked={c.key === selected}
                  onChange={() => {
                    select(c.key);
                    setCorrection("");
                  }}
                />
                <span>
                  {c.org} · #{c.number} · {c.title}
                  <small>{c.label}</small>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {confirm ? (
          <div className="op-form op-warn">
            {confirm === "attach" && target ? (
              <p>
                Attach this text to{" "}
                <strong>
                  {target.org} · #{target.number} · {target.title}
                </strong>{" "}
                as {target.label}? This adds {reply.photoCount ? "the text and photos" : "the text"} to{" "}
                {target.org}’s Messages and records the reply on the order.
              </p>
            ) : confirm === "dismiss" ? (
              <p>
                Remove this text from review without attaching it to an order?
                {reply.photoCount > 0 && " This also deletes the attached photos."}
              </p>
            ) : (
              <p>The match changed. Cancel and review the available orders.</p>
            )}
            {confirm === "attach" && mismatch && (
              <label>
                The text says #{reply.reference}. Verify the correct job first, then type {target.number} to
                correct the reference.
                <input
                  inputMode="numeric"
                  autoComplete="off"
                  value={correction}
                  onChange={(event) => setCorrection(event.target.value)}
                />
              </label>
            )}
            <div className="op-actions">
              <button className="od-btn" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className="od-btn od-primary"
                disabled={
                  confirm === "attach" && (!target || (!!mismatch && correction !== String(target.number)))
                }
                onClick={() =>
                  confirm === "attach" && target
                    ? resolve(reply.id, target.role, target.id, mismatch ? correction : undefined)
                    : resolve(reply.id, "dismiss")
                }
              >
                {confirm === "attach" ? "Confirm attachment" : "Confirm dismissal"}
              </button>
            </div>
          </div>
        ) : (
          <div className="op-actions">
            {choices.length > 0 && (
              <button className="od-btn" disabled={!target} onClick={() => setConfirm("attach")}>
                Attach text
              </button>
            )}
            <button className="op-link" onClick={() => setConfirm("dismiss")}>
              Dismiss
            </button>
          </div>
        )}
      </div>
    </details>
  );
}

export function NeedsMatch({
  replies,
  resolve,
  busy,
}: {
  replies: PendingReply[];
  resolve: Resolve;
  busy: boolean;
}) {
  if (!replies.length) return null;
  return (
    <fieldset className="op-unmatched" disabled={busy} aria-busy={busy}>
      <legend>
        Needs a match <span>{replies.length}</span>
      </legend>
      <p className="op-hint">
        Texts across all clients. Choose an order or dismiss the text. Neither action sends a message.
      </p>
      {replies.map((reply) => (
        <Match key={reply.id} reply={reply} resolve={resolve} />
      ))}
    </fieldset>
  );
}
