"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode, type FormEvent } from "react";
import { openClient } from "@/app/actions/access";
import { Icon, type IconName } from "@/components/icon";
import { useBackLayer } from "@/components/workspace-back";
import { formatDate, formatDateTime } from "@/lib/dates";
import { decisionFor, leadNumbers, numberKey, leadCities as cities, stages, signals, due, finalStage, type Lead, type DailyScan, scanSources } from "@/lib/owner-model";
import type { Account } from "@/lib/owner-store";
import { WebsiteContenders } from "./website-contenders";
import { websiteVendors } from "@/lib/owner-contenders";
import { Outreach } from "./outreach";
import { angles, assess, callStatus, clientTypes, type ClientType } from "@/lib/owner-fit";
import { FitDetails, FitFields, ScoreStrip } from "./fit";
import { GoogleLinks } from "./google-links";
import { RankFields, RankStrip, rankOrders, rankPriority } from "./google-rank";
import { leadGoogleLinks } from "@/lib/owner-google";
import { priority } from "@/lib/owner-priority";
import { saveOwner, importOwnerLeads, updateLead } from "./actions";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const short = (s: string) => formatDate(s).split(",")[0];
type View = "leads" | "clients" | "follow";
const clientHints: Record<ClientType, string> = {
  "Facilities management": "Site operators and buyers who may need help managing maintenance.",
  "Vendor back office": "Contractors who may need office support. Ask how they handle missed calls and booking.",
  "Website package": "Businesses with a website issue or a site outside the top 10 organic Google results.",
};
type Props = {
  leadTitle: string;
  leads: Lead[];
  removed: Pick<Lead, "id" | "revision" | "name" | "cities" | "service">[];
  accounts: Account[];
  today: string;
  initialView: View;
  problem: boolean;
  startImport: boolean;
  startCalls: boolean;
  startPicks: boolean;
  startWebsites?: boolean;
  startLead?: string;
  discovery: DailyScan | null;
};
type Panel = { kind: "lead" | "account" | "add"; id: string };
const icon: Record<Lead["kind"], IconName> = {
  Bid: "work",
  Subcontract: "board",
  "Vendor intake": "vendors",
  Project: "buildings",
  Referral: "chat",
  Permit: "buildings",
  Prospect: "vendors",
};
const cleanNumber = (s: string) => s.replace(/[^\d+]/g, "");
function LeadImport({ done }: { done: (count: number, research?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await importOwnerLeads(new FormData(form));
      if (typeof result.added === "number") {
        form.reset();
        done(result.added, result.research);
      } else setError(result.error || "Unable to import.");
    } catch {
      setError("Check your connection and retry. Existing records are kept.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="od-upload" onSubmit={submit}>
      <label>
        Choose a lead or contact file
        <input name="file" type="file" accept=".json,application/json" required />
      </label>
      <button className="od-btn od-primary" disabled={busy}>
        {busy ? "Importing…" : "Import leads"}
      </button>
      <p className="od-sub">Lead files add new prospects. Contact files update research on matching leads. No messages are sent.</p>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
function Contacts({ email, phone }: { email?: string | null; phone?: string | null }) {
  return (
    <span className="od-contact">
      {email && <a href={"mailto:" + encodeURIComponent(email).replace("%40", "@")}>{email}</a>}
      {phone && <a href={"tel:" + cleanNumber(phone)}>{phone}</a>}
    </span>
  );
}
function When({ lead: l, today }: { lead: Lead; today: string }) {
  const elapsed = l.deadline && l.deadline < today;
  return (
    <span className="od-tags">
      {l.stage !== "New" && <b>{l.stage}</b>}
      {l.next && !finalStage(l.stage) && <b className={due(l, today) ? "od-alert" : ""}>Follow up {short(l.next)}</b>}
      {l.deadline && (
        <b className={elapsed ? "od-alert" : "od-date"}>
          {elapsed ? "Date passed" : l.kind === "Subcontract" ? "Prime bid" : "Bid opening"} · {short(l.deadline)}
        </b>
      )}
      {l.target && (
        <b>
          {l.target < today ? "Check status" : "Est. finish"} · {short(l.target)}
        </b>
      )}
    </span>
  );
}
function Filter({
  label,
  value,
  options,
  set,
}: {
  label: string;
  value: string;
  options: readonly string[];
  set: (s: string) => void;
}) {
  return (
    <select aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </select>
  );
}
function PanelWindow({
  title,
  tag,
  children,
  close,
}: {
  title: string;
  tag: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useBackLayer(true, close);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="od-modal"
      aria-labelledby="od-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="od-sheet">
        <header>
          <div>
            <span className="od-kicker">{tag}</span>
            <h2 id="od-title">{title}</h2>
          </div>
          <button type="button" className="od-btn" aria-label="Close" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
function Editor({
  mode,
  id,
  revision,
  children,
  done,
}: {
  mode: "track" | "profile" | "add";
  id: string;
  revision: number;
  children: ReactNode;
  done: (id: string) => void;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    const data = new FormData(e.currentTarget);
    data.set("mode", mode);
    data.set("id", id);
    data.set("revision", String(revision));
    try {
      const r = await saveOwner(data);
      if (r.error || !r.id) setError(r.error || "Unable to save.");
      else done(r.id);
    } catch {
      setError("Could not confirm the save. Refresh to check the record.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <form onSubmit={submit} className="od-editor">
      {children}
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="od-btn od-primary" disabled={saving}>
        {saving
          ? "Saving…"
          : mode === "add"
            ? "Add lead"
            : mode === "profile"
              ? "Save client details"
              : "Save progress"}
      </button>
    </form>
  );
}
function PersonFields({ contact = "", email = "", phone = "", lead = false }: {
  contact?: string; email?: string; phone?: string; lead?: boolean;
}) {
  return (
    <>
      <label>
        Contact name
        <input name={lead ? "person" : "contact"} maxLength={lead ? 100 : 140} defaultValue={contact} />
      </label>
      <div className="od-pair">
        <label>
          Email
          <input name="email" type="email" maxLength={254} defaultValue={email} />
        </label>
        <label>
          Phone
          <input name="phone" type="tel" maxLength={30} defaultValue={phone} />
        </label>
      </div>
    </>
  );
}
function LeadRemoval({
  lead, restore = false, done,
}: {
  lead: Pick<Lead, "id" | "revision" | "name" | "review">;
  restore?: boolean;
  done: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change() {
    if (busy) return;
    if (!restore && !window.confirm(
      "Remove " + lead.name + " from Grun Leads? " +
      (lead.review ? "The pending draft will be discarded. " : "") +
      "You can restore this lead with its notes and history from Removed.",
    )) return;
    setBusy(true);
    setError("");
    try {
      const result = await updateLead(lead.id, lead.revision, restore ? { mode: "restoreLead" } : { mode: "remove" });
      if (result.error) setError(result.error);
      else done();
    } catch {
      setError("Unable to confirm the change. Refresh and check Removed before trying again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="od-btn" onClick={change} disabled={busy}
        aria-label={restore ? "Restore " + lead.name : undefined}>
        {busy ? "Saving…" : restore ? "Restore" : "Remove lead"}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
function LeadDetails({
  l,
  leads,
  city,
  accounts,
  today,
  done,
  restricted,
}: {
  l: Lead;
  leads: Lead[];
  city: string;
  accounts: Account[];
  today: string;
  done: () => void;
  restricted: boolean;
}) {
  const rank = priority(l, today);
  const d = decisionFor(l);
  const numbers = new Map([l.phone, d?.direct, d?.office].filter((n): n is string => !!n).map(n => [numberKey(n), n]));
  const shared = [...numbers].flatMap(([digits, label]) => {
    const others = leads.filter(other => other.id !== l.id && leadNumbers(other).includes(digits));
    if (!others.length) return [];
    const names = others.slice(0, 2).map(other => other.name).join(", ");
    return [label + " is also listed for " + names + (others.length > 2 ? " and others." : ".")];
  });
  return (
    <>
      <Outreach l={l} city={city} restricted={restricted} shared={shared} />
      <section>
        <When lead={l} today={today} />
        <h3>
          {l.service} · {l.cities.join(", ")}
        </h3>
        <FitDetails lead={l} today={today} restricted={restricted} />
        <p>{l.reason}</p>
        <details className="gl-fold">
          <summary>Priority {rank.score}/100 · Why this score?</summary>
          <div className="gl-flow">
            <p className="od-sub">
              Higher scores move calls up your list. They don’t estimate revenue or closing odds.
            </p>
            {rank.reasons.map((reason) => (
              <span key={reason}>{reason}</span>
            ))}
          </div>
        </details>
        {l.step && !restricted && !finalStage(l.stage) && <p className="od-note">{l.step}</p>}
        <p className="od-sub">
          {l.kind === "Referral" ? "Added" : "Checked"} {formatDate(l.checked)}
          {l.sources.length > 0 ? " · Sources" : ""}
        </p>
        <div className="od-line">
          {l.sources.map((s) => (
            <a key={s.href} target="_blank" rel="noopener noreferrer" href={s.href}>
              {s.label}
            </a>
          ))}
        </div>
      </section>
      <Editor mode="track" revision={l.revision} id={l.id} done={done}>
        <h3>Private progress</h3>
        <FitFields lead={l} />
        <RankFields lead={l} />
        <div className="od-pair">
          <label>
            Stage
            <select name="stage" defaultValue={l.stage}>
              {stages.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            Follow up
            <input type="date" name="next" defaultValue={l.next} />
          </label>
        </div>
        <label>
          Link to workspace
          <select name="clientId" defaultValue={l.clientId}>
            <option value="">No linked client</option>
            {accounts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Notes
          <textarea
            name="notes"
            maxLength={4000}
            rows={3}
            placeholder="Contact history, quote or next step"
            defaultValue={l.notes}
          />
        </label>
      </Editor>
    </>
  );
}
function AddLead({ done }: { done: (id: string) => void }) {
  return (
    <Editor mode="add" id="" revision={0} done={done}>
      <label>
        Business or project
        <input name="name" maxLength={140} required />
      </label>
      <div className="od-pair">
        <label>
          City
          <select name="city">
            {cities.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Service
          <input name="service" defaultValue="Cleaning" required maxLength={60} />
        </label>
      </div>
      <label>
        Why reach out?
        <textarea name="reason" maxLength={380} required rows={2} />
      </label>
      <p className="od-sub">Add at least one way to reach them.</p>
      <PersonFields lead />
      <FitFields />
      <RankFields />
      <label>
        Contact link
        <input name="portal" type="url" maxLength={2048} placeholder="https://" />
      </label>
      <label>
        Suggested message
        <textarea name="draft" rows={3} maxLength={1800} />
      </label>
    </Editor>
  );
}
function ClientDetails({
  a,
  leads,
  select,
  done,
}: {
  a: Account;
  leads: Lead[];
  select: (id: string) => void;
  done: () => void;
}) {
  const linked = leads.filter((l) => l.clientId === a.id);
  const d = a.details;
  return (
    <>
      <section>
        <div className="od-grid">
          <span>
            Open work<strong>{a.orders.length}</strong>
          </span>
          <span>
            Pending approvals<strong>{a.orders.filter((o) => o.approval === "pending").length}</strong>
          </span>
          <span>
            Recorded bills<strong>{money.format(a.cents / 100)}</strong>
          </span>
          <span>
            Monthly fee<strong>{d.fee ? money.format(Number(d.fee)) : "Unset"}</strong>
          </span>
        </div>
        <p className="od-sub">
          Bills include all recorded work order invoices except cancellations. Workspace coordination fee {a.feePercent}
          %. Times in {a.timezone}.
        </p>
        {d.contact && <h3>{d.contact}</h3>}
        <Contacts {...d} />
        {d.services && <p>{d.services}</p>}
        {d.renewal && <p>Renewal · {formatDate(d.renewal)}</p>}
        {!a.home ? (
          <form action={openClient.bind(null, a.id)}>
            <button className="od-btn od-primary">Open client workspace</button>
          </form>
        ) : (
          <Link href="/dashboard" className="od-btn">
            Open home workspace
          </Link>
        )}
      </section>
      <section className="od-folds">
        <details>
          <summary>People · {a.contacts.length}</summary>
          {a.contacts.map((p) => (
            <div key={p.email}>
              <strong>{p.name}</strong> · {p.role}
              <Contacts {...p} />
            </div>
          ))}
          {!a.contacts.length && <p>No active users.</p>}
        </details>
        <details>
          <summary>Sites · {a.sites.length}</summary>
          {a.sites.map((s, i) => (
            <div key={i}>{s}</div>
          ))}
          {!a.sites.length && <p>No top-level locations yet.</p>}
        </details>
        <details>
          <summary>Open work · {a.orders.length}</summary>
          {a.orders.map((w) => (
            <div key={w.number}>
              <strong>
                #{w.number} · {w.title}
              </strong>
              <p>
                {w.priority}
                {w.due ? " · Due " + formatDate(w.due) : ""}
                {w.approval === "pending" ? " · Awaiting approval" : ""}
              </p>
            </div>
          ))}
          {!a.orders.length && <p>No open work.</p>}
        </details>
        <details>
          <summary>Projects · {a.projects.length}</summary>
          {a.projects.map((p, i) => (
            <div key={i}>
              {p.name} · {p.status.replace("_", " ")}
              {p.target ? " · " + formatDate(p.target) : ""}
            </div>
          ))}
          {!a.projects.length && <p>No unfinished projects.</p>}
        </details>
        <details>
          <summary>Vendors · {a.vendors.length}</summary>
          {a.vendors.map((v, i) => (
            <div key={i}>
              <strong>{v.name}</strong> · {v.trades.join(", ")}
              <Contacts {...v} />
            </div>
          ))}
          {!a.vendors.length && <p>No active vendors.</p>}
        </details>
        {linked.map((l) => (
          <button key={l.id} className="od-btn" onClick={() => select(l.id)}>
            Lead · {l.name}
          </button>
        ))}
      </section>
      <Editor mode="profile" id={a.id} revision={a.revision} done={done}>
        <h3>Private account details</h3>
        <p className="od-sub">Only visible here. Changes leave client access and billing untouched.</p>
        <PersonFields {...d} />
        <div className="od-pair">
          <label>
            Monthly fee ($)
            <input
              type="number"
              name="fee"
              min={0}
              max="99999999.99"
              step="0.01"
              inputMode="decimal"
              defaultValue={d.fee}
            />
          </label>
          <label>
            Renewal
            <input type="date" name="renewal" defaultValue={d.renewal} />
          </label>
        </div>
        <label>
          Services
          <textarea name="services" rows={2} maxLength={800} defaultValue={d.services} />
        </label>
        <label>
          Notes
          <textarea name="notes" rows={3} maxLength={4000} defaultValue={d.notes} />
        </label>
      </Editor>
    </>
  );
}

function MorningScan({
  scan,
  today,
  only,
  toggle,
}: {
  scan: DailyScan | null;
  today: string;
  only: boolean;
  toggle: () => void;
}) {
  const current = scan?.day === today;
  const count = scan?.ids.length ?? 0;
  const added = count + (count === 1 ? " lead added" : " leads added");
  const failed = scan?.failed ?? [];
  const checked = scanSources.filter((s) => !failed.includes(s));
  return (
    <div className="od-scan">
      <details>
        <summary>
          Morning scan · {current ? (failed.length === scanSources.length ? "Unavailable" : added) : "From 6:30 AM CT"}
          {current && failed.length > 0 && failed.length < scanSources.length && <span> · Partial</span>}
        </summary>
        {scan && (
          <p>
            Last check {formatDateTime(new Date(scan.at), "America/Chicago")} CT{current ? "" : " · " + added}
          </p>
        )}
        {scan && checked.length > 0 && <p>Checked {checked.join(", ")}.</p>}
        {scan && failed.length > 0 && (
          <p>
            Couldn’t check {(scan.issues.length ? scan.issues : failed).join(", ")}.
            {current && scan.attempt < 3 ? " Retrying in about an hour." : " Will try again on the next scan."}
          </p>
        )}
        <p>
          Each morning we add every new match across all six cities. Permit filings cover the last 21 days. Verify
          interest before quoting.
        </p>
      </details>
      {count > 0 && (
        <button type="button" className="od-btn" aria-pressed={only} onClick={toggle}>
          {only ? "Show all" : current ? "View new" : "Last scan"}
        </button>
      )}
    </div>
  );
}

export function OrganizationDesk({
  leadTitle,
  leads,
  removed,
  accounts,
  today,
  initialView,
  problem,
  discovery,
  startImport,
  startCalls,
  startPicks,
  startWebsites,
  startLead,
}: Props) {
  const [list, selectList] = useState<"all" | "calls" | "picks" | "websites" | "review" | "blocked" | "removed">(startWebsites ? "websites" : startPicks ? "picks" : startCalls ? "calls" : "all");
  const [showImport, toggleImport] = useState(startImport);
  const [order, sortBy] = useState(startPicks ? "Best fit" : "Priority");
  const [angle, chooseAngle] = useState("");
  const [clientType, chooseClientType] = useState<ClientType | "">("");
  const [contactFilter, chooseContact] = useState("");
  const contactMatch = (l: Lead) => {
    const d = l.researched ? undefined : decisionFor(l);
    if (contactFilter === "Named contact") return !!(l.person || d?.person);
    if (contactFilter === "Direct phone") return !!d?.direct;
    if (contactFilter === "Direct email") return !!d?.email;
    if (contactFilter === "Name needed") return !(l.person || d?.person);
    if (contactFilter === "Research pending") return !l.researched && !d;
    return true;
  };
  const assessments = useMemo(() => new Map(leads.map(l => [l.id, assess(l)])), [leads]);
  const fit = (l: Lead) => assessments.get(l.id)!;
  const vendors = websiteVendors(leads, today, fit);
  const websites = list === "websites";
  const standardList = !websites && list !== "removed";
  const byRank = rankOrders.includes(order);
  const byMetric = (l: Lead) => byRank ? rankPriority(l, order)
    : fit(l).scores[order as keyof ReturnType<typeof assess>["scores"]]?.score ?? 0;
  const blocked = new Set(leads.filter(l => l.blocked).flatMap(leadNumbers));
  const allowed = (l: Lead) => !l.blocked && !leadNumbers(l).some(n => blocked.has(n));
  const status = (l: Lead) => callStatus(l, today, !allowed(l));
  const callable = (l: Lead) => !status(l);
  const pick = (l: Lead) => !!l.callBatch && callable(l);
  const scores = new Map(leads.map((l) => [l.id, priority(l, today).score]));
  const score = (l: Lead) => scores.get(l.id) ?? 0;
  const [onlyScan, setOnlyScan] = useState(false);
  const [view, setView] = useState<View>(initialView);
  const [panel, setPanel] = useState<Panel | null>(() => startLead && leads.some(l => l.id === startLead && !l.blocked) ? { kind: "lead", id: startLead } : null);
  const [q, query] = useState("");
  const [city, chooseCity] = useState("");
  const [service, chooseService] = useState("");
  const [kind, chooseKind] = useState("");
  const [stage, chooseStage] = useState("");
  const [notice, notify] = useState("");
  const clients = view === "clients",
    follow = view === "follow";
  const clear = () => {
    selectList("all");
    setOnlyScan(false);
    query("");
    chooseCity("");
    chooseStage("");
    chooseService("");
    chooseKind("");
    chooseAngle("");
    chooseClientType("");
    chooseContact("");
  };
  function switchView(v: View) {
    setView(v);
    toggleImport(false);
    clear();
    notify("");
  }
  function open(kind: Panel["kind"], id = "") {
    notify("");
    setPanel({ kind, id });
  }
  const done = () => {
    setPanel(null);
    notify("Saved privately.");
  };
  const lead = leads.find((l) => l.id === panel?.id),
    account = accounts.find((a) => a.id === panel?.id);
  const match = (...values: unknown[]) => values.join(" ").toLowerCase().includes(q.trim().toLowerCase());
  const active = leads.filter((l) => !l.blocked && !finalStage(l.stage));
  const dated = active.filter((l) => l.next);
  const matches = (
    follow
      ? [...dated].sort((a, b) => a.next.localeCompare(b.next))
      : [...leads].sort(
          (a, b) =>
            (order === "Priority"
              ? score(b) - score(a)
              : order === "Newest"
                ? b.checked.localeCompare(a.checked)
                : order === "Best fit"
                  ? fit(b).bestScore - fit(a).bestScore
                  : byMetric(b) - byMetric(a)) || a.name.localeCompare(b.name),
        )
  ).filter(
    (l) =>
      (!onlyScan || discovery?.ids.includes(l.id)) &&
      contactMatch(l) && (!angle || fit(l).angle === angle) &&
      (list === "picks" ? pick(l) : list === "calls"
        ? callable(l)
        : list === "review"
          ? !!l.review
          : list === "blocked"
            ? !!l.blocked
            : !l.blocked) &&
      (stage ? stage === l.stage : list === "blocked" || list === "review" || onlyScan || !finalStage(l.stage)) &&
      (!city || l.cities.some((c) => c === city)) &&
      (!kind || kind === l.kind) &&
      (!service || service === l.service) &&
      match(
        l.name,
        l.cities,
        l.contact,
        l.person,
        !l.researched && decisionFor(l)?.person, !l.researched && decisionFor(l)?.role, decisionFor(l)?.direct, decisionFor(l)?.office,
        decisionFor(l)?.email, decisionFor(l)?.officeEmail,
        l.segment,
        l.phone,
        l.email,
        l.service,
        l.rank?.keyword,
        l.rank?.domain,
        l.kind,
        l.reason,
        l.notes,
        l.step,
      ),
  );
  // Counts respect all other filters. A contractor can qualify for several offers.
  const forType = (type: ClientType | "") => type ? matches.filter(l => fit(l).clientTypes.includes(type)) : matches;
  const filtered = forType(clientType);
  const orgs = accounts
    .filter((a) =>
      match(
        a.name,
        a.sites,
        a.details.contact,
        a.details.services,
        a.details.email,
        a.details.phone,
        a.contacts.map((p) => [p.name, p.phone, p.email]),
      ),
    )
    .sort((a, b) => Number(a.home) - Number(b.home));
  const external = accounts.filter((a) => !a.home);
  const totals = external.reduce(
    (sum, a) => ({
      sites: sum.sites + a.sites.length,
      work: sum.work + a.orders.length,
      approvals: sum.approvals + a.orders.filter((o) => o.approval === "pending").length,
      fee: sum.fee + Math.round(Number(a.details.fee) * 100),
      configured: sum.configured + Number(!!a.details.fee),
    }),
    { sites: 0, work: 0, approvals: 0, fee: 0, configured: 0 },
  );
  const days = leads
    .filter((l) => l.kind !== "Referral")
    .map((l) => l.checked)
    .sort();
  const tabs: [View, string, number][] = [
    ["leads", leadTitle, active.length],
    ["follow", "Follow-ups", dated.length],
    ["clients", "Clients", external.length],
  ];
  return (
    <div className="od">
      <header className="od-title">
        <div>
          <div className="od-kicker">
            <Icon name="safety" className="size-4" /> Only you
          </div>
          <h1>Organization</h1>
        </div>
        {clients ? (
          <Link href="/clients" className="od-btn">
            Manage clients
          </Link>
        ) : (
          <button className="od-btn od-primary" onClick={() => open("add")}>
            <Icon name="plus" className="size-4" />
            Add lead
          </button>
        )}
      </header>
      <Link className="od-operations" href="/organization/operations" prefetch={false}>
        <Icon name="work" /> Steward Operations
        <span>Review work orders</span>
        <Icon name="down" className="size-4 -rotate-90" />
      </Link>
      <nav aria-label="Organization views">
        {tabs.map(([v, label, n]) => (
          <button key={v} aria-pressed={view === v} onClick={() => switchView(v)}>
            {label}
            <span>{n}</span>
          </button>
        ))}
      </nav>
      {view === "leads" && (
        <Link className="od-operations" href="/organization/visibility" prefetch={false}>
          <Icon name="board" /> Contractors without a website
          <span>Google Visibility Score · Maps and review growth</span>
          <Icon name="down" className="size-4 -rotate-90" />
        </Link>
      )}
      {view === "leads" && (
        <Link className="od-operations" href="/organization/markets" prefetch={false}>
          <Icon name="search" /> Market intelligence
          <span>Top 10 trades by city</span>
          <Icon name="down" className="size-4 -rotate-90" />
        </Link>
      )}
      {view === "leads" && (
        <Link className="od-operations" href="/organization/rank-rent" prefetch={false}>
          <Icon name="buildings" /> Rank &amp; Rent
          <span>Find opportunities across 200 services</span>
          <Icon name="down" className="size-4 -rotate-90" />
        </Link>
      )}
      {problem && <p role="alert">Some records could not be loaded. Check the private data source before editing.</p>}
      {notice && (
        <p role="status" className="od-notice">
          {notice}
        </p>
      )}
      {clients && (
        <div className="od-grid od-summary" aria-label="Client totals excluding home">
          <span>
            Client sites<strong>{totals.sites}</strong>
          </span>
          <span>
            Open work<strong>{totals.work}</strong>
          </span>
          <span>
            Awaiting approval<strong>{totals.approvals}</strong>
          </span>
          <span>
            Monthly fees · {totals.configured}/{external.length} set
            <strong>{totals.configured ? money.format(totals.fee / 100) : "Unset"}</strong>
          </span>
        </div>
      )}
      {view === "leads" && list === "all" && !showImport && (
        <MorningScan
          scan={discovery}
          today={today}
          only={onlyScan}
          toggle={() => {
            clear();
            setOnlyScan(!onlyScan);
          }}
        />
      )}
      {view === "leads" && (
        <>
          <div className="gl-toolbar">
            {(
              [
                ["all", "All leads", active.length],
                ["calls", "Call list", leads.filter(callable).length],
                ["picks", "RGV picks", leads.filter(pick).length],
                ["websites", "Website contenders", vendors.filter(e => e.group === "Ranked").length],
                ["review", "Review", leads.filter((l) => l.review).length],
                ["blocked", "Blocked", leads.filter((l) => l.blocked).length],
                ["removed", "Removed", removed.length],
              ] as const
            ).map(([value, label, n]) =>
              !n && (value === "blocked" || (value === "removed" && list !== value)) ? null : (
                <button
                  type="button"
                  key={value}
                  aria-pressed={list === value && !onlyScan}
                  onClick={() => {
                    clear();
                    selectList(value);
                    toggleImport(false);
                    if (value === "picks") sortBy("Best fit");
                    else if (list === "picks") sortBy("Priority");
                  }}
                >
                  {label} <b>{n}</b>
                </button>
              ),
            )}
            <button type="button" aria-expanded={showImport} onClick={() => toggleImport(!showImport)}>
              Import
            </button>
          </div>
          {showImport && (
            <LeadImport
              done={(n, research) => {
                clear();
                toggleImport(false);
                if (research) return notify(research);
                notify(
                  n
                    ? n + " leads imported. Open Call list to work through your numbers."
                    : "All leads already on file.",
                );
              }}
            />
          )}
          {list === "picks" && <p className="gl-hint">Researched businesses ready to call. Tap a name for the contact, call script and sources.</p>}
          {list === "calls" && <p className="gl-hint">New calls and due follow-ups. Tap for a script and call log.</p>}
          {list === "review" && (
            <p className="gl-hint">Each message needs your approval. Open a draft to edit, discard or approve it.</p>
          )}
        </>
      )}
      {websites && <WebsiteContenders entries={vendors} open={id => open("lead", id)} />}
      {list === "removed" && (
        <div className="od-list" role="region" aria-label="Removed leads">
          {removed.map(item => (
            <div className="od-row" key={item.id}>
              <div className="od-body" style={{ gridColumn: "1 / -1" }}>
                <strong>{item.name}</strong>
                <span>{item.service} · {item.cities.join(", ")}</span>
                <div className="od-line">
                  <LeadRemoval lead={item} restore done={() => notify(item.name + " restored.")} />
                </div>
              </div>
            </div>
          ))}
          {!removed.length && <div className="od-empty">No removed leads.</div>}
        </div>
      )}
      {standardList && !clients && leads.length > 0 && (
        <div className="gl-client-types" role="group" aria-label="Potential client type">
          {(["", ...clientTypes] as const).map(type => (
            <button
              type="button"
              key={type}
              aria-pressed={type === clientType}
              onClick={() => chooseClientType(type)}
            >
              <span>{type || "All client types"}</span>
              <b>{forType(type).length}</b>
            </button>
          ))}
        </div>
      )}
      {!clients && clientType && <p className="gl-hint">{clientHints[clientType]}</p>}
      {standardList && (clients || leads.length > 0) && (
        <div className="od-filters">
          <label className="od-search">
            <Icon name="search" />
            <input
              type="search"
              aria-label="Search"
              placeholder={clients ? "Search accounts, people or sites" : "Search leads"}
              value={q}
              onChange={(e) => query(e.target.value)}
            />
          </label>
          {!clients && (
            <>
              {!follow && (
                <select aria-label="Sort leads" value={order} onChange={(e) => sortBy(e.target.value)}>
                  <option>Priority</option>
                  <option>Best fit</option>
                  {angles.map(a => <option key={a} value={a}>{a} score</option>)}
                  <optgroup label="Google · weakest first">
                    {rankOrders.map(label => <option key={label}>{label}</option>)}
                  </optgroup>
                  <option>Newest</option>
                  <option>Name</option>
                </select>
              )}
              <Filter label="All angles" value={angle} options={[...angles, "Research first"]} set={chooseAngle} />
              <Filter label="All contacts" value={contactFilter}
                options={["Named contact", "Direct phone", "Direct email", "Name needed", "Research pending"]} set={chooseContact} />
              <Filter label="All cities" value={city} options={cities} set={chooseCity} />
              {list === "all" && (
                <>
                  <Filter
                    label="All services"
                    value={service}
                    options={Array.from(new Set(leads.map((l) => l.service))).sort()}
                    set={chooseService}
                  />
                  <Filter label="All sources" value={kind} options={signals} set={chooseKind} />
                  <Filter
                    label="Active stages"
                    value={stage}
                    options={follow ? stages.filter((s) => !finalStage(s)) : stages}
                    set={chooseStage}
                  />
                </>
              )}
            </>
          )}
        </div>
      )}
      {standardList && (clients || leads.length > 0 || follow) && (
        <>
          <div className="od-meta">
            <span aria-live="polite">
              {clients
                ? external.length + " client" + (external.length !== 1 ? "s" : "") + " · Home shown separately"
                : follow
                  ? filtered.filter((l) => due(l, today)).length + " due by today"
                  : filtered.length +
                    (filtered.length === 1 ? " result" : " results") +
                    (byRank ? " · Weakest rankings first" : days.length ? " · Research from " + formatDate(days.at(-1)) : "")}
            </span>
            {(onlyScan || q || (!clients && (stage || city || kind || service || angle || clientType || contactFilter))) && (
              <button onClick={clear}>Clear filters</button>
            )}
          </div>
          <div className="od-list">
            {clients
              ? orgs.map((a) => (
                  <button className="od-row" key={a.id} onClick={() => open("account", a.id)}>
                    <span className="od-mark">
                      <Icon name={a.home ? "home" : "buildings"} />
                    </span>
                    <span className="od-body">
                      <span className="od-type">
                        {a.home ? "Home workspace" : "Client"}
                        {a.details.contact ? " · " + a.details.contact : ""}
                      </span>
                      <strong>{a.name}</strong>
                      <span>
                        {a.sites.length} {a.sites.length === 1 ? "site" : "sites"} · {a.contacts.length}{" "}
                        {a.contacts.length === 1 ? "person" : "people"} · {a.orders.length} open ·{" "}
                        {a.orders.filter((o) => o.approval === "pending").length} pending approval
                      </span>
                    </span>
                    <span className="od-tags">
                      {a.details.fee && <b>{money.format(Number(a.details.fee))} / mo</b>}
                      {a.details.renewal && <b>Renews {short(a.details.renewal)}</b>}
                    </span>
                    <Icon name="down" className="size-4 -rotate-90" />
                  </button>
                ))
              : filtered.map((l) => (
                  <div className="od-row gl-lead" key={l.id}>
                    <span className="od-mark" data-kind={l.kind}>
                      <Icon name={icon[l.kind]} />
                    </span>
                    <span className="od-body">
                      <span className="od-type">
                        <span className="gl-score">Priority {score(l)}</span>{" "}
                        {l.kind === "Permit" ? "Permit prospect" : l.kind} · {l.service} · {l.cities.join(", ")}
                      </span>
                      <strong>
                        <button type="button" className="gl-open" onClick={() => open("lead", l.id)}>{l.name}</button>
                      </strong>
                      {allowed(l) && (l.person || (!l.researched && decisionFor(l))) && <span className="gl-person">
                        {l.person || decisionFor(l)?.person || "Ask for " + decisionFor(l)?.role}
                        {!l.researched && decisionFor(l)?.direct && " · Direct phone"}
                        {!l.researched && decisionFor(l)?.email && " · Direct email"}
                      </span>}
                      <ScoreStrip fit={fit(l)} hold={status(l)} />
                      <RankStrip rank={l.rank} />
                      {list === "calls" || list === "picks" ? (
                        <span>
                          {decisionFor(l)?.direct && !l.researched ? "Direct " + decisionFor(l)?.direct : l.phone} · {l.contact || (!l.researched && decisionFor(l)?.role) || l.person || "Business line"}
                        </span>
                      ) : (
                        <span>{l.reason}</span>
                      )}
                      {l.review && (
                        <span className="gl-pending">
                          {l.review.state === "Review" ? l.review.channel + " for approval" : "Check delivery"}
                        </span>
                      )}
                      <GoogleLinks name={l.name} links={leadGoogleLinks(l, city)} />
                    </span>
                    <When lead={l} today={today} />
                    <Icon name="down" className="size-4 -rotate-90" />
                  </div>
                ))}
            {!(clients ? orgs : filtered).length && (
              <div className="od-empty">
                {follow && !dated.length
                  ? "Set a follow-up date inside a lead to see it here."
                  : list === "review" && !leads.some((l) => l.review)
                    ? "No messages waiting for approval."
                    : list === "picks" && !leads.some(pick)
                    ? "No RGV picks are due to call. All saved leads are still available under All leads."
                    : list === "calls" && !leads.some(callable)
                      ? "No new calls or follow-ups due."
                      : "No matches. Try a different filter."}
              </div>
            )}
          </div>
        </>
      )}

      {standardList && !clients && leads.length > 0 && (
        <p className="od-foot">
          Select a lead for evidence, contact options and a draft. Confirm availability and any addenda before quoting.
        </p>
      )}
      {panel?.kind === "add" && (
        <PanelWindow title="Add a lead" tag="Private referral" close={() => setPanel(null)}>
          <AddLead
            done={() => {
              switchView("leads");
              done();
            }}
          />
        </PanelWindow>
      )}
      {panel?.kind === "lead" && lead && (
        <PanelWindow key={lead.id} title={lead.name} tag={lead.kind} close={() => setPanel(null)}>
          <LeadDetails l={lead} leads={leads} city={city} restricted={!allowed(lead)} today={today} accounts={accounts} done={done} />
          {!lead.blocked && (!lead.review || lead.review.state === "Review") && (
            <section>
              <div className="od-line">
                <LeadRemoval lead={lead} done={() => {
                  setPanel(null);
                  notify(lead.name + " moved to Removed in Grun Leads.");
                }} />
              </div>
            </section>
          )}
        </PanelWindow>
      )}
      {panel?.kind === "account" && account && (
        <PanelWindow
          key={account.id}
          title={account.name}
          tag={account.home ? "Home workspace" : "Client workspace"}
          close={() => setPanel(null)}
        >
          <ClientDetails a={account} leads={leads} select={(id) => open("lead", id)} done={done} />
        </PanelWindow>
      )}
    </div>
  );
}
