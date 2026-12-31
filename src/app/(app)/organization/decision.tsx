"use client";

import { useState } from "react";
import { formatDate } from "@/lib/dates";
import { decisionFor, type Lead } from "@/lib/owner-model";
import { callScript, scriptFor, scripts, type Script } from "@/lib/owner-script";

export function ContactBrief({ lead: l }: { lead: Lead }) {
  const d = decisionFor(l);
  const status = l.lookup?.status;
  if (!d) return (
    <p className="od-sub" role="status">
      {status === "Unavailable" ? "Automatic search failed. Use Find contacts to try again."
        : status === "Retrying" ? "Automatic search will retry."
        : status === "Searching" ? "Looking for a public business contact…"
        : l.review || ["Won", "Pass"].includes(l.stage) ? "Contact research paused."
        : "Queued for contact research. Refresh later to see results."}
    </p>
  );
  const fields = [
    ["Direct phone", d.direct || "Unconfirmed"],
    ["Work email", d.email || "Unconfirmed"],
    ["Business line", d.office],
    ["Shared inbox", d.officeEmail],
  ];
  return (
    <div className="gl-contact">
      <div className="od-kicker">{l.researched ? "Public research · Saved contact above" :
        d.person ? "Who to ask for" : "Name unconfirmed · Ask for"}</div>
      <h3>{d.person || d.role}</h3>
      {d.person && <div className="od-sub">{d.role}</div>}
      <dl>{fields.map(([label, value]) => value ? (
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
      ) : null)}</dl>
      <p className="gl-best"><b>Best way to reach them</b>{d.best}</p>
      {d.note && <p className="od-sub">{d.note}</p>}
      <div className="od-line">
        <small>Researched {formatDate(d.checked)}</small>
        {d.sources.map((href, i) => (
          <a href={href} key={href} target="_blank" rel="noopener noreferrer"
            title={new URL(href).hostname}>{d.sources.length > 1 ? "Source " + (i + 1) : "Source"}</a>
        ))}
      </div>
    </div>
  );
}

export function ScriptGuide({ lead }: { lead: Lead }) {
  const preferred = scriptFor(lead);
  const [kind, setKind] = useState<Script>(preferred);
  const [copied, setCopied] = useState("");
  const lines = callScript(lead, kind);
  return (
    <details className="gl-fold gl-script">
      <summary>Call script · {kind}</summary>
      <div className="gl-flow">
        {preferred === "Vendor intake"
          ? <small>Follow the posted instructions. Use this only if calls are allowed.</small>
          : <select value={kind} aria-label="Call script" onChange={e => {
              setKind(e.target.value as Script);
              setCopied("");
            }}>{scripts.filter(s => s !== "Vendor intake").map(s => <option key={s}>{s}</option>)}</select>}
        {lines.map(([label, text]) => <div key={label}><b className="od-kicker">{label}</b>{text}</div>)}
        <button type="button" className="od-btn" onClick={async () => {
          try {
            await navigator.clipboard.writeText(lines.map(([label, text]) => label + "\n" + text).join("\n\n"));
            setCopied("Script copied");
          } catch { setCopied("Select the script text to copy it."); }
        }}>Copy script</button>
        {copied && <small role="status">{copied}</small>}
      </div>
    </details>
  );
}
