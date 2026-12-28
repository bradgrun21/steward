import { Fragment, useState } from "react";
import { Icon } from "@/components/icon";
import { dollars } from "@/lib/money";
import type { MatchedReply, PendingReply } from "@/lib/contractor-replies";
import type { Job } from "@/lib/owner-operations";

const clock = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Chicago",
});
export const when = (s: string | number) => clock.format(new Date(s)) + " CT";

export type Resolve = (id: string, action: "attach" | "dismiss" | "review", order?: string) => void;

function Original({ reply }: { reply: MatchedReply | PendingReply }) {
  return (
    <div className="op-original">
      {"vendor" in reply && <strong>{reply.vendor}</strong>}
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
  const { reply, previousReplies } = job;
  if (!reply) return null;
  const { insight, unread } = reply;
  const moreUnread = previousReplies.some((r) => r.unread);
  return (
    <section className="op-thread" aria-label="Contractor replies">
      <div className="op-line">
        <h3>{unread ? "New contractor text" : "Latest contractor text"}</h3>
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
      <div className="op-proposal">
        <div className="op-line">
          <h3>Steward’s summary</h3>
          {reply.pending ? <small>AI checking…</small> : insight.source === "ai" && <small>AI-assisted</small>}
        </div>
        <p>{unread ? job.advice.vendor.reason : insight.summary}</p>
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
  const target = reply.candidates.find((c) => c.id === selected);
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
        {!reply.candidates.length && <p className="op-hint">No eligible work orders to attach.</p>}
        {!confirm && reply.candidates.length > 0 && (
          <fieldset className="op-candidates">
            <legend>Choose one work order</legend>
            {reply.candidates.map((c) => (
              <label key={c.id} className="op-confirm">
                <input
                  type="radio"
                  name={"match-" + reply.id}
                  checked={c.id === selected}
                  onChange={() => select(c.id)}
                />
                <span>
                  {c.org} · #{c.number} · {c.title}
                  <small>{c.vendor}</small>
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
                for {target.vendor}? This adds {reply.photoCount ? "the text and photos" : "the text"} to{" "}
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
            <div className="op-actions">
              <button className="od-btn" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className="od-btn od-primary"
                disabled={confirm === "attach" && !target}
                onClick={() => resolve(reply.id, confirm, confirm === "attach" ? target?.id : undefined)}
              >
                {confirm === "attach" ? "Confirm attachment" : "Confirm dismissal"}
              </button>
            </div>
          </div>
        ) : (
          <div className="op-actions">
            {reply.candidates.length > 0 && (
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
