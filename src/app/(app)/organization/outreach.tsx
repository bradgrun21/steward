"use client";

import { useState, type FormEvent } from "react";
import { formatDate, formatDateTime } from "@/lib/dates";
import { assess, batchPitch } from "@/lib/owner-fit";
import { leadGoogleLinks } from "@/lib/owner-google";
import { GoogleLinks } from "./google-links";
import { RankDetails } from "./google-rank";
import { decisionFor, finalStage, leadReferences, numberKey, outcomes, type Lead, type Review } from "@/lib/owner-model";
import type { Candidate } from "@/lib/owner-research";
import type { OutreachInput, OutreachResult } from "@/lib/owner-outreach";
import { searchContacts } from "./research";
import { ContactBrief, ScriptGuide } from "./decision";
import { updateLead } from "./actions";

type Change = (input: OutreachInput) => Promise<boolean>;
type Channel = "Email" | "Text";

function ContactEditor({ l, save }: { l: Lead; save: Change }) {
  const [busy, setBusy] = useState(false);
  const [businessName, setBusinessName] = useState(l.name);
  const [removeSources, setRemoveSources] = useState<string[]>([]);
  const [removePhones, setRemovePhones] = useState<string[]>([]);
  const references = leadReferences(l);
  const otherLines = linesFor(l).filter(([key]) => key !== "saved");
  const [results, setResults] = useState<Candidate[]>([]);
  const [error, setError] = useState("");
  const [details, setDetails] = useState({
    contact: l.contact,
    person: l.person || "",
    phone: l.phone,
    email: l.email,
    source: l.researched?.source ?? (l.verifiedOn ? l.sources[0]?.href ?? "" : ""),
    verifiedOn: l.verifiedOn || "",
  });
  const d = decisionFor(l);
  const [checked, check] = useState(false);
  async function research() {
    setBusy(true);
    setError("");
    setResults([]);
    try {
      const answer = await searchContacts(l.id);
      setResults(answer.results ?? []);
      setError(answer.error ?? "");
    } catch {
      setError("Could not finish the search. Your saved contact is unchanged.");
    } finally {
      setBusy(false);
    }
  }
  function field(key: keyof typeof details) {
    return {
      value: details[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        setDetails({ ...details, [key]: e.target.value });
        check(false);
      },
    };
  }
  return (
    <details className="gl-fold gl-edit-lead">
      <summary>Edit lead &amp; references</summary>
      <div className="gl-flow">
        <form
          className="gl-flow"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ mode: "contact", businessName, details, checked, removeSources, removePhones });
          }}
        >
          <label className="od-field">
            Business name
            <input required maxLength={140} value={businessName} onChange={e => {
              setBusinessName(e.target.value);
              check(false);
            }} />
          </label>
          <div className="od-pair">
            <label className="od-field">
              Contact name
              <input maxLength={100} {...field("person")} />
            </label>
            <label className="od-field">
              Role or department
              <input maxLength={140} {...field("contact")} />
            </label>
            <div>
              <label className="od-field">
                Phone
                <input type="tel" maxLength={30} {...field("phone")} />
              </label>
              {details.phone && <button className="gl-unlink" type="button" onClick={() => {
                setDetails({ ...details, phone: "" });
                check(false);
              }}>Remove number</button>}
            </div>
            <label className="od-field">
              Email
              <input type="email" maxLength={254} {...field("email")} />
            </label>
          </div>
          {otherLines.map(([key, value]) => {
            const removing = removePhones.includes(value);
            return <div className="gl-reference" key={key}>
              <span>{key === "direct" ? "Direct" : "Office"} · {removing ? <s>{value}</s> : value}</span>
              <button type="button" className="gl-unlink" onClick={() => {
                setRemovePhones(removing ? removePhones.filter(n => n !== value) : [...removePhones, value]);
                if (!removing && sameLine(value, details.phone)) {
                  setDetails({ ...details, phone: "" });
                  check(false);
                }
              }}>{removing ? "Undo" : "Remove number"}</button>
            </div>;
          })}
          <small>Removing a number only affects this lead. Leave the phone blank if you don’t know the right one.</small>
          {references.size > 0 && <div>
            <strong>References</strong>
            {[...references].map(([url, label]) => {
              const removing = removeSources.includes(url);
              return <div className="gl-reference" key={url}>
                <div>
                  <small>{label}</small>
                  <a href={url} rel="noreferrer" target="_blank" title={url}>
                    {removing ? <s>{url}</s> : url}
                  </a>
                </div>
                <button type="button" className="gl-unlink" onClick={() => {
                  setRemoveSources(removing ? removeSources.filter(v => v !== url) : [...removeSources, url]);
                  if (!removing && details.source === url) {
                    setDetails({ ...details, source: "" });
                    check(false);
                  } else if (removing && !details.source && l.researched?.source === url) {
                    setDetails({ ...details, source: url });
                  }
                }}>{removing ? "Undo" : "Remove"}</button>
              </div>;
            })}
          </div>}
          <label className="od-field">
            Contact source link
            <input type="url" placeholder="https://" maxLength={2048} {...field("source")} />
          </label>
          <label className="gl-check">
            <input type="checkbox" checked={checked} onChange={(e) => check(e.target.checked)} />I checked the phone or
            email against the linked source today.
          </label>
          {l.review && <small>Saving changes discards your pending draft.</small>}
          <button className="od-btn od-primary" disabled={!businessName.trim()}>Save changes</button>
        </form>
        <details className="gl-fold">
          <summary>Research contact</summary>
          <div className="gl-flow">
            <p className="od-sub">
              Only the business name and cities go to Anthropic for up to two web searches. Verify the location and source
              before saving.
            </p>
            {d && (d.direct || d.email || d.office || d.officeEmail) && (
              <button type="button" className="od-btn" onClick={() => {
                setDetails({
                  contact: d.role, person: d.person, source: d.sources[0] || "", verifiedOn: "",
                  phone: d.direct || d.office, email: d.email || d.officeEmail,
                });
                check(false);
              }}>Load researched contact into form</button>
            )}
            <div className="od-line">
              <button className="od-btn" type="button" disabled={busy} onClick={research}>
                {busy ? "Searching…" : "Find contacts"}
              </button>
              <a
                href={
                  "https://www.google.com/search?q=" +
                  encodeURIComponent(l.name + " " + l.cities.join(" ") + " TX business contact")
                }
                target="_blank"
                rel="noreferrer"
              >
                Search manually
              </a>
            </div>
            {error && <p role="alert">{error}</p>}
            {results.map((item, i) => (
              <div className="od-note gl-flow" key={i}>
                <strong>{[item.person, item.contact, item.phone, item.email].filter(Boolean).join(" · ")}</strong>
                <small>{item.quote}</small>
                <div className="od-line">
                  <a href={item.href} target="_blank" rel="noreferrer">
                    Open source
                  </a>
                  <button
                    type="button"
                    className="od-btn"
                    onClick={() => {
                      setDetails({
                        ...details,
                        contact: item.contact,
                        person: item.person || "",
                        phone: item.phone,
                        email: item.email,
                        source: item.href,
                      });
                      check(false);
                    }}
                  >
                    Use in form
                  </button>
                </div>
              </div>
            ))}
          </div>
        </details>
      </div>
    </details>
  );
}

type Line = "saved" | "direct" | "office";

const sameLine = (a: string, b?: string) => !!b && numberKey(a) === numberKey(b);

function linesFor(l: Lead) {
  const d = decisionFor(l);
  const lines = new Map<Line, string>();
  if (l.phone) lines.set("saved", l.phone);
  for (const key of ["direct", "office"] as const) {
    const n = d?.[key];
    if (n && ![...lines.values()].some(v => sameLine(n, v))) lines.set(key, n);
  }
  return [...lines].sort((a, b) => l.researched ? 0 : Number(sameLine(b[1], d?.direct)) - Number(sameLine(a[1], d?.direct)));
}

function LogCall({ l, save, line, setLine }: { l: Lead; save: Change; line: Line; setLine: (v: Line) => void }) {
  const lines = linesFor(l);
  const [outcome, pick] = useState<(typeof outcomes)[number]>("Spoke");
  return (
    <details className="gl-fold">
      <summary>Log call or stop contact</summary>
      <form
        className="gl-flow"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const next = String(new FormData(e.currentTarget).get("next") || "");
          void save({ mode: "call", outcome, next, line });
        }}
      >
        {lines.length > 1 && <label className="od-field">
          Number called
          <select value={line} onChange={e => setLine(e.target.value as Line)}>
            {lines.map(([key, number]) => <option key={key} value={key}>{number}</option>)}
          </select>
        </label>}
        <div className="od-pair">
          <label className="od-field">
            Outcome
            <select value={outcome} onChange={(e) => pick(e.target.value as typeof outcome)}>
              {outcomes.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          {outcome !== "Do not contact" && (
            <label className="od-field">
              Follow up
              <input type="date" name="next" defaultValue={l.next} />
            </label>
          )}
        </div>
        {l.review && <small>Saving this outcome clears your pending message.</small>}
        <button className="od-btn od-primary">{outcome === "Do not contact" ? "Stop contact" : "Save call"}</button>
      </form>
    </details>
  );
}

function Compose({ l, channel, save, close }: { l: Lead; channel: Channel; save: Change; close: () => void }) {
  const email = channel === "Email";
  const initial = l.review?.channel === channel ? l.review : undefined;
  const greeting = l.person ? "Hi " + (/^Dr\. /i.test(l.person) ? l.person : l.person.split(" ")[0]) + "," : "Hello,";
  const fit = assess(l);
  const guided = l.callBatch || l.findings || l.market;
  const body = guided && fit.angle !== "Research first"
    ? (batchPitch(l) || greeting + " This is Brad with Grun Solutions. " + fit.question)
    : l.kind === "Prospect"
      ? greeting +
        " this is Brad with Grun Solutions. We can provide a quote for " +
        l.service.toLowerCase() +
        " at " +
        l.name +
        ". Could we schedule a 15-minute walkthrough this week to confirm the scope?"
      : l.draft ||
        greeting +
          " I’m following up about " +
          l.service.toLowerCase() +
          " for " +
          l.name +
          ". What would be a good time to discuss the scope?";
  return (
    <form
      className="gl-flow"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        void save({
          mode: "review",
          channel,
          subject: String(form.get("subject") || ""),
          body: String(form.get("body")),
        }).then((ok) => {
          if (ok) close();
        });
      }}
    >
      <strong>
        {channel} to {email ? l.email : l.phone}
      </strong>
      {email && !!l.cc.length && <p>CC · {l.cc.join(", ")}</p>}
      {email && (
        <label className="od-field">
          Subject
          <input
            name="subject"
            maxLength={180}
            required
            defaultValue={initial?.subject ?? (l.service + " for " + l.name).slice(0, 180)}
          />
        </label>
      )}
      <label className="od-field">
        Message
        <textarea
          rows={6}
          name="body"
          maxLength={email ? 1800 : 480}
          required
          defaultValue={initial?.body ?? (email ? body : body.slice(0, 480))}
        />
      </label>
      <p className="od-sub">Use for requested follow-ups. Saving creates a private draft for review.</p>
      <div className="od-line">
        <button className="od-btn od-primary">Save for review</button>
        <button type="button" className="od-btn" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Pending({ d, save, edit }: { d: Review; save: Change; edit: () => void }) {
  const [consent, setConsent] = useState(false);
  const email = d.channel === "Email";
  const hold = d.state !== "Review";
  return (
    <div className="gl-flow gl-preview">
      <h3>{hold ? "Check delivery" : d.channel + " · Awaiting your approval"}</h3>
      <div>
        From · {d.sender}
        <br />
        To · {d.to}
        {!!d.cc.length && (
          <>
            <br />
            CC · {d.cc.join(", ")}
          </>
        )}
      </div>
      {d.subject && <strong>{d.subject}</strong>}
      <p className="gl-copy">{d.body}</p>
      {hold ? (
        <>
          <p>Check the email provider before continuing. This may have been sent. No automatic retry.</p>
          <button type="button" className="od-btn" onClick={() => save({ mode: "resolve", verified: true })}>
            I checked delivery · Clear hold
          </button>
        </>
      ) : (
        <>
          <label className="gl-check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />I verified every
            recipient requested or opted in to this {email ? "email" : "text"}.
          </label>
          <div className="od-line">
            <button type="button" className="od-btn" onClick={edit}>
              Edit
            </button>
            <button type="button" className="od-btn" onClick={() => save({ mode: "cancel" })}>
              Discard
            </button>
          </div>
          <button
            type="button"
            className="od-btn od-primary"
            disabled={!consent}
            onClick={() => save({ mode: "approve", approved: true, permission: true, token: d.token })}
          >
            {email ? "Approve and send email" : "Approve text for Messages"}
          </button>
          {!email && <small>Send manually from your phone after approval.</small>}
        </>
      )}
    </div>
  );
}

export function Outreach({ l, city, restricted, shared }: {
  l: Lead; city: string; restricted: boolean; shared: string[];
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<OutreachResult>({});
  const [mode, compose] = useState<Channel | null>(null);
  const [editing, edit] = useState(false);
  const hold = !!l.review && l.review.state !== "Review";
  const save: Change = async (command) => {
    if (busy) return false;
    setBusy(true);
    setFeedback({});
    try {
      const result = await updateLead(l.id, l.revision, command);
      if (!result.error && command.mode === "contact") setLine("saved");
      setFeedback(result);
      return !result.error;
    } catch {
      setFeedback({ error: "Unable to confirm. Refresh and check history before trying again." });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const link = l.researched?.source;
  const google = leadGoogleLinks(l, city);
  const d = decisionFor(l);
  const lines = linesFor(l);
  const [selected, setLine] = useState<Line>(lines[0]?.[0] ?? "saved");
  const line = lines.some(([key]) => key === selected) ? selected : lines[0]?.[0] ?? "saved";
  return (
    <section>
      <div className="gl-public">
        <GoogleLinks name={l.name} links={google} />
        <p className="od-sub">Check the business name, location and phone before relying on a listing.</p>
        <RankDetails rank={l.rank} />
      </div>
      <fieldset className="gl-flow" disabled={busy}>
        {l.blocked ? (
          <>
            <h3>Do not contact</h3>
            <details className="gl-fold">
              <summary>Manage restriction</summary>
              <button type="button" className="od-btn" onClick={() => save({ mode: "restore" })}>
                Permission restored · Remove block
              </button>
            </details>
          </>
        ) : (
          <>
            {shared.length > 0 && <p className="gl-pending" role="alert">
              Verify before calling. {shared.join(" · ")}
            </p>}
            {!hold && !mode && <ContactEditor key={"contact-" + l.revision} l={l} save={save} />}
            {!restricted && !l.researched && <ContactBrief lead={l} />}
            {(!d || l.researched || (l.person && l.person !== d.person)) && <>
              <h3>{[l.person, l.contact].filter(Boolean).join(" · ") || "Business contact"}</h3>
              <div className="od-line">
                {l.phone && <span>{l.phone}</span>}
                {l.email && <span>{l.email}</span>}
              </div>
            </>}
            {d && !l.researched && ((l.phone && ![d.office, d.direct].includes(l.phone)) ||
              (l.email && ![d.officeEmail, d.email].includes(l.email))) && <div className="od-line">
              {l.phone && ![d.office, d.direct].includes(l.phone) && <span>On file · {l.phone}</span>}
              {l.email && ![d.officeEmail, d.email].includes(l.email) && <span>On file · {l.email}</span>}
            </div>}
            {l.researched && !restricted && d && <details className="gl-fold">
              <summary>Original contact research</summary>
              <ContactBrief lead={l} />
            </details>}
            {!lines.length && !l.email && !l.portal && <p className="od-sub">No contact details yet. Use Edit lead &amp; references to add one.</p>}
            {(l.verifiedOn || link) && (l.researched || !d) && (
              <p className="od-sub">
                {l.verifiedOn ? "Contact checked " + formatDate(l.verifiedOn) : "Saved contact"}{" "}
                {link && (
                  <a href={link} target="_blank" rel="noreferrer">
                    View source
                  </a>
                )}
              </p>
            )}
            {restricted && <p role="alert">This phone number is blocked on another lead.</p>}
            {!hold && !finalStage(l.stage) && (
              <>
                {l.draft && !l.callBatch && !l.findings && !restricted && !l.review && !mode && <p className="od-note gl-copy">{l.draft}</p>}
                <div className="od-line">
                  {!restricted && lines.map(([key, number]) => (
                    <a key={key} className={"od-btn" + (key === lines[0]?.[0] ? " od-primary" : "")}
                      onClick={() => setLine(key)} href={"tel:" + number.replace(/[^\d+]/g, "")}>
                      {sameLine(number, d?.direct) ? "Direct" : sameLine(number, d?.office) ? "Office" : "Call"} {number}
                    </a>
                  ))}
                  {l.portal && !google.portalIsMapsSearch && (
                    <a className="od-btn" target="_blank" rel="noreferrer" href={l.portal}>
                      {l.market || l.kind === "Permit" ? "Open business link" : "Open website"}
                    </a>
                  )}
                  {!l.review && !mode && l.email && (
                    <button type="button" className="od-btn" onClick={() => compose("Email")}>
                      Draft email
                    </button>
                  )}
                  {!l.review && !mode && l.phone && !restricted && (
                    <button type="button" className="od-btn" onClick={() => compose("Text")}>
                      Draft text
                    </button>
                  )}
                </div>
              </>
            )}
            {!hold && !mode && !restricted && !finalStage(l.stage) && <ScriptGuide lead={l} />}
            {l.review && (!mode || hold) && (
              <Pending
                key={l.review.token}
                d={l.review}
                save={save}
                edit={() => {
                  edit(true);
                  compose(l.review!.channel);
                }}
              />
            )}
            {mode && !hold && (!l.review || editing) && (
              <Compose
                key={mode}
                l={l}
                channel={mode}
                save={save}
                close={() => {
                  compose(null);
                  edit(false);
                }}
              />
            )}
            {!hold && !mode && (
              <>
                {!finalStage(l.stage) && <LogCall l={l} line={line} setLine={setLine} save={save} key={"log-" + l.revision} />}
              </>
            )}
          </>
        )}
        {busy && <p role="status">Working…</p>}
        {feedback.error && <p role="alert">{feedback.error}</p>}
        {feedback.notice && <p role="status">{feedback.notice}</p>}
        {feedback.text && sameLine(feedback.text.phone, l.phone) && !l.blocked && !restricted && (
          <div className="gl-flow">
            <p className="od-note">{feedback.text.body}</p>
            <a
              className="od-btn od-primary"
              href={"sms:" + feedback.text.phone + "?body=" + encodeURIComponent(feedback.text.body)}
            >
              Open Messages
            </a>
            <small>If the text field is empty, copy the approved message above.</small>
          </div>
        )}
        {!!l.history?.length && (
          <details className="gl-fold">
            <summary>Activity · {l.history.length}</summary>
            {l.history.map((item, i) => (
              <div className="gl-entry" key={i}>
                <strong>{item.action}</strong> · {formatDateTime(new Date(item.at), "America/Chicago")} CT
                <div className="od-sub">{item.to}</div>
                {item.message && (
                  <details>
                    <summary>Message</summary>
                    {item.message.cc.length > 0 && <div>CC · {item.message.cc.join(", ")}</div>}
                    <strong>{item.message.subject}</strong>
                    <p className="gl-copy">{item.message.body}</p>
                  </details>
                )}
              </div>
            ))}
          </details>
        )}
      </fieldset>
    </section>
  );
}
