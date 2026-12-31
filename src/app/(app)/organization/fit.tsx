import { angles, assess, batchPitch, callStatus, facts } from "@/lib/owner-fit";
import { accessLevels, opportunityLevels, siteTypes, webTypes, tradeTypes, type Lead } from "@/lib/owner-model";

export function ScoreStrip({ fit, hold }: { fit: ReturnType<typeof assess>; hold: string }) {
  return (
    <span className="gl-fit">
      <span className="gl-recommend">
        {hold ? hold + " · " + fit.angle : fit.angle === "Research first" ? fit.angle : "Lead with " + fit.angle}
      </span>
      <span className="gl-marks">
        {angles.map((a) => (
          <span key={a} data-top={!hold && a === fit.angle}>
            {a === "Website & leads" ? "Web" : a} <b>{fit.scores[a].score}</b>
          </span>
        ))}
      </span>
      {fit.verifyWebsite && <span className="gl-pending">Website unverified</span>}
      {fit.clientTypes.length > 0 && (
        <span className="gl-client-fit">Potential fit · {fit.clientTypes.join(" · ")}</span>
      )}
    </span>
  );
}

export function FitDetails({ lead, today, restricted }: { lead: Lead; today: string; restricted: boolean }) {
  const fit = assess(lead);
  const status = callStatus(lead, today, restricted);
  const f = facts(lead);
  return (
    <div className="gl-brief">
      <ScoreStrip fit={fit} hold={status} />
      {!status && <p>{batchPitch(lead) || fit.question}</p>}
      {fit.verifyWebsite && <p className="od-sub">
        Check the business website on Google, then update Website under Private progress.
      </p>}
      <small>{[f.site, f.web, f.trade, f.rating && f.rating.toFixed(1) + " ★", f.reviews != null && f.reviews + " reviews"]
        .filter(Boolean).join(" · ")}</small>
      <details className="gl-fold">
        <summary>Why these three scores?</summary>
        <p className="od-sub">
          A lead can fit several offers. The Vendor score helps you decide who to hire.
          Vendor back office identifies contractors who might hire you.
        </p>
        {!lead.market && !lead.findings && <p>Estimated from the saved lead. Confirm the details under Private progress.</p>}
        <div className="gl-web-score">
          <b>Website &amp; leads · {fit.scores["Website & leads"].score}/100</b>
          <p className="od-sub">Higher scores mean more opportunity. Unknowns earn zero points.</p>
          <dl>
            {fit.webFactors.map(factor => (
              <div key={factor.label}>
                <dt>{factor.label} <b>{factor.points}/{factor.max}</b></dt>
                <dd className="od-sub">{factor.reason}</dd>
              </div>
            ))}
          </dl>
        </div>
        {(["Facilities", "Vendor"] as const).map(a => (
          <p key={a}><b>{a} · {fit.scores[a].score}/100</b><br />{fit.scores[a].reasons.join(" · ")}</p>
        ))}
      </details>
    </div>
  );
}

export function FitFields({ lead }: { lead?: Lead }) {
  const f = lead ? facts(lead) : undefined;
  return (
    <details className="gl-fold">
      <summary>{lead ? "Update scoring details" : "Scoring details (optional)"}</summary>
      <div className="gl-flow">
        <p className="od-sub">Change what you know, then save to recalculate all three scores.</p>
        <div className="od-pair">
          <label>Premises
            <select name="site" defaultValue={f?.site}>
              {siteTypes.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <label>Website
            <select name="web" defaultValue={f?.web}>
              {webTypes.map((s) => <option key={s} value={s}>
                {s === "No site found" ? "No site found (unverified)" : s}
              </option>)}
            </select>
          </label>
        </div>
        <label>Vendor potential
          <select name="trade" defaultValue={f?.trade}>
            {tradeTypes.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <div className="od-pair">
          <label>Google stars<input name="rating" type="number" min="1" max="5" step="0.1" defaultValue={f?.rating} /></label>
          <label>Reviews<input name="reviews" type="number" min="0" max="10000000" defaultValue={f?.reviews} /></label>
        </div>
        <label>Missed calls and lead capture
          <select name="capture" defaultValue={f?.capture ?? "Unknown"}>
            {opportunityLevels.map(s => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label>Online booking and automation
          <select name="booking" defaultValue={f?.booking ?? "Unknown"}>
            {opportunityLevels.map(s => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label>Decision-maker access
          <select name="access" defaultValue={f?.access ?? "Automatic"}>
            {accessLevels.map(s => <option key={s}>{s}</option>)}
          </select>
        </label>
        <p className="od-sub">Automatic uses the saved contact details. Mark a gap only when you have evidence.</p>
      </div>
    </details>
  );
}
