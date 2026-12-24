import { receiveEventReply } from "./event-alerts";
import { and, asc, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { techByPhone } from "./job-techs";
import type { User, Vendor } from "@/db/schema";
import { LEGAL } from "./legal";
import { FOOTER, TEMPLATES, senderName, templateText, type TemplateKey } from "./sms-templates";
import { chat, findPlace, nameFrom, startsNew } from "./text-intake";
import { placeRef, readRef } from "./text-signs";
import { operatorOrgId } from "./operator";
import { logSms, recordOptOut, toE164 } from "./sms";
import { savePhotoBuffer } from "./uploads";
import { createWorkOrder } from "./work-orders";
import { triageSoon } from "./triage";

// What happens when someone texts the Steward number.
//  - A vendor: the reply is kept with the job they were last texted about.
//  - Anyone else, staff or not: a text describing a problem opens a work
//    order straight away, so nothing is lost, and goes through approval like
//    any other. The reply asks for a photo and more details, and whatever they
//    send in the next few minutes is added to that work order. A number with
//    no name on file is asked for a first and last name, which is saved as a
//    contact. A greeting on its own ("Hi") opens nothing.
// Every message and photo is kept, whoever it is from.

const { users, vendors, smsMessages, smsSignups, workOrders, workOrderEvents, locations } = schema;
// how the answer to "which building and room?" is noted when it matches nothing listed
const WHERE_NOTE = "Where, by text: ";

const STOP_WORDS = new Set(["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "revoke", "optout"]);
const KEYWORDS = new Set([...STOP_WORDS, "start", "unstop", "yes", "help", "info"]);
const ADD_MINUTES = 20;
// someone not on file can't flood the list
const STRANGER_DAILY_LIMIT = 5;

export type Sender =
  | { kind: "staff"; orgId: string; user: User }
  | { kind: "vendor"; orgId: string; vendor: Vendor }
  | { kind: "other"; orgId: string };

/** Works out who a number belongs to. Staff who agreed to texts come first. */
export async function whoTexted(number: string): Promise<Sender | null> {
  const db = await getDb();
  const digits = number.slice(1);
  const vs = (await db.select().from(vendors).where(isNotNull(vendors.phone))).filter((v) => toE164(v.phone) === number);
  const [firstIn] = await db
    .select({ orgId: smsMessages.orgId, at: smsMessages.createdAt })
    .from(smsMessages)
    .where(and(eq(smsMessages.phone, digits), eq(smsMessages.direction, "in")))
    .orderBy(asc(smsMessages.createdAt))
    .limit(1);
  // Typing a number into Settings doesn't prove it's yours. A number another
  // client already had on file (as a vendor, or as someone who texted in)
  // before then stays with that client.
  const staff = (await db.select().from(users).where(and(isNotNull(users.phone), isNotNull(users.smsConsentAt), eq(users.active, true))))
    .filter((u) => toE164(u.phone) === number)
    .filter((u) => !vs.some((v) => v.orgId !== u.orgId && v.createdAt < u.smsConsentAt!) && !(firstIn && firstIn.orgId !== u.orgId && firstIn.at < u.smsConsentAt!))
    .sort((a, b) => a.smsConsentAt!.getTime() - b.smsConsentAt!.getTime());
  if (staff.length) return { kind: "staff", orgId: staff[0].orgId, user: staff[0] };
  if (vs.length) {
    // the same vendor can work for several clients: go with whoever texted them last
    const [last] = await db
      .select({ vendorId: smsMessages.vendorId })
      .from(smsMessages)
      .where(and(eq(smsMessages.phone, digits), eq(smsMessages.direction, "out"), isNotNull(smsMessages.vendorId)))
      .orderBy(desc(smsMessages.createdAt))
      .limit(1);
    const vendor = vs.find((v) => v.id === last?.vendorId) ?? vs.find((v) => v.smsConsentAt) ?? vs[0];
    return { kind: "vendor", orgId: vendor.orgId, vendor };
  }
  // someone not on file goes where they last texted in; a text sent *to* them by another client doesn't move them
  const [lastIn] = await db.select({ orgId: smsMessages.orgId }).from(smsMessages).where(and(eq(smsMessages.phone, digits), eq(smsMessages.direction, "in"))).orderBy(desc(smsMessages.createdAt)).limit(1);
  const [before] = lastIn ? [lastIn] : await db.select({ orgId: smsMessages.orgId }).from(smsMessages).where(eq(smsMessages.phone, digits)).orderBy(desc(smsMessages.createdAt)).limit(1);
  const orgId = before?.orgId ?? (await operatorOrgId());
  return orgId ? { kind: "other", orgId } : null;
}

/** Fetches the pictures attached to a text. Only ever from the texting service itself. */
async function fetchPhotos(orgId: string, params: Record<string, string>): Promise<string[]> {
  const count = Math.min(Number(params.NumMedia ?? 0) || 0, 10);
  const allowed = new Set(["api.twilio.com", new URL(process.env.TWILIO_API_BASE || "https://api.twilio.com").host]);
  const auth = `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID?.trim()}:${process.env.TWILIO_AUTH_TOKEN?.trim()}`).toString("base64")}`;
  const saved: string[] = [];
  for (let i = 0; i < count; i++) {
    try {
      const url = new URL(params[`MediaUrl${i}`] ?? "");
      if (!allowed.has(url.host)) continue;
      const res = await fetch(url, { headers: { Authorization: auth }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) continue;
      const name = await savePhotoBuffer(orgId, Buffer.from(await res.arrayBuffer()));
      if (name) saved.push(name);
    } catch (e) {
      console.error("Could not fetch a texted photo", e);
    }
  }
  return saved;
}

function titleOf(body: string): { title: string; description: string | null } {
  const text = body.trim().replace(/\r/g, "");
  const first = text.split("\n")[0];
  if (first.length <= 90) return { title: first, description: text.length > first.length ? text.slice(first.length).trim() : null };
  const cut = first.slice(0, 90).replace(/\s+\S*$/, "");
  return { title: `${cut}…`, description: text };
}

/**
 * Handles one incoming text. Returns the reply to send back, or null for none.
 * `params` are the fields the texting service posted; the caller has already
 * checked they are genuine.
 */
export async function receiveText(params: Record<string, string>, base: string): Promise<string | null> {
  const number = toE164(params.From);
  if (!number) return null;
  const db = await getDb();
  const providerId = params.MessageSid || params.SmsSid || null;
  if (providerId) {
    const [seen] = await db.select({ id: smsMessages.id }).from(smsMessages).where(eq(smsMessages.providerId, providerId)).limit(1);
    if (seen) return null; // delivered twice
  }
  const sender = await whoTexted(number);
  if (!sender) return null;
  // a technician a vendor listed on a job: what they text back belongs to that job
  const tech = sender.kind === "other" ? await techByPhone(number.slice(1)) : null;
  if (tech) sender.orgId = tech.wo.orgId;
  let body = (params.Body ?? "").trim().slice(0, 4000);
  // a text started from a room's sign carries that room's code. It says which
  // room, and for a number that isn't on file, whose building it is.
  let signPlace: string | null = null;
  const sign = sender.kind === "vendor" ? null : readRef(body);
  if (sign) {
    const match = (await db.select({ id: locations.id, orgId: locations.orgId }).from(locations)).filter((l) => placeRef(l.id) === sign.ref);
    const place = match.length === 1 ? match[0] : null;
    if (place && sender.kind === "other") sender.orgId = place.orgId;
    if (place && place.orgId === sender.orgId) signPlace = place.id;
    body = sign.rest;
  }
  const word = body.toLowerCase().replace(/[^a-z]/g, "");
  const photos = await fetchPhotos(sender.orgId, params);
  const phone = number.slice(1);
  const keep = (extra: { workOrderId?: string | null; handled?: boolean } = {}) =>
    logSms({
      orgId: sender.orgId,
      direction: "in",
      phone,
      body,
      photos,
      providerId,
      vendorId: sender.kind === "vendor" ? sender.vendor.id : null,
      userId: sender.kind === "staff" ? sender.user.id : null,
      ...extra,
    });

  if (params.OptOutType === "STOP" || STOP_WORDS.has(word)) {
    await keep();
    await recordOptOut(number);
    return null; // the texting service sends the STOP confirmation itself
  }
  if (KEYWORDS.has(word) && !photos.length) {
    await keep();
    return null;
  }

  if (providerId && await receiveEventReply(db, sender.orgId, number, body, providerId)) {
    await keep();
    return null;
  }
  if (tech) {
    await keep({ workOrderId: tech.wo.id });
    if (!body && !photos.length) return null;
    if (photos.length) await db.update(workOrders).set({ photos: [...tech.wo.photos, ...photos] }).where(eq(workOrders.id, tech.wo.id));
    const what = [photos.length ? `${photos.length} photo${photos.length === 1 ? "" : "s"}` : null, body ? `"${body.slice(0, 500)}"` : null].filter(Boolean).join(" with ");
    await db.insert(workOrderEvents).values({ orgId: sender.orgId, workOrderId: tech.wo.id, userId: null, type: "vendor", body: `${tech.tech.name}, the technician, texted ${what}` });
    if (!photos.length) return null;
    const [org] = await db.select({ smsName: schema.organizations.smsName, smsTemplates: schema.organizations.smsTemplates }).from(schema.organizations).where(eq(schema.organizations.id, sender.orgId));
    const thanks = `${senderName(org, LEGAL.brand)}: Thank you. ${photos.length === 1 ? "The picture was" : `${photos.length} pictures were`} added to work order #${tech.wo.number}.`;
    await logSms({ orgId: sender.orgId, direction: "out", phone, body: thanks, workOrderId: tech.wo.id });
    return thanks;
  }

  if (sender.kind === "vendor") {
    // tie the reply to the job this vendor was last texted about
    const [last] = await db
      .select({ workOrderId: smsMessages.workOrderId })
      .from(smsMessages)
      .where(and(eq(smsMessages.orgId, sender.orgId), eq(smsMessages.phone, phone), eq(smsMessages.direction, "out"), isNotNull(smsMessages.workOrderId)))
      .orderBy(desc(smsMessages.createdAt))
      .limit(1);
    const workOrderId = last?.workOrderId ?? null;
    await keep({ workOrderId });
    if (workOrderId) {
      const what = [body ? `"${body.slice(0, 500)}"` : null, photos.length ? `${photos.length} photo${photos.length === 1 ? "" : "s"} (see Messages)` : null].filter(Boolean).join(" with ");
      await db.insert(workOrderEvents).values({ orgId: sender.orgId, workOrderId, userId: null, type: "vendor", body: `${sender.vendor.name} texted: ${what}` });
    }
    return null;
  }

  const orgId = sender.orgId;
  const user = sender.kind === "staff" ? sender.user : null;
  // how a number with no login is written on its work orders
  const contactText = prettyPhone(phone);
  const known = user ? user.name : ((await contacts(orgId)).get(phone)?.name ?? null);
  if (!body && !photos.length) {
    await keep();
    return null;
  }

  // the work order this person texted in a few minutes ago, if any
  const since = new Date(Date.now() - ADD_MINUTES * 60 * 1000);
  const mine = user ? eq(workOrders.createdById, user.id) : eq(workOrders.reporterContact, contactText);
  const [recent] = await db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.orgId, orgId), mine, eq(workOrders.source, "text"), gt(workOrders.createdAt, since)))
    .orderBy(desc(workOrders.createdAt))
    .limit(1);

  // from a sign, only what was typed after "Room: " says whether there's a problem
  const typed = signPlace ? body.replace(/^[^:]*:\s*/, "") : body;
  if (signPlace && !typed && !photos.length) {
    await keep({ handled: true });
    return reply(sender, phone, "hello", {}, null);
  }
  const small = photos.length ? null : chat(typed);
  if (small === "thanks" || (small === "hello" && recent)) {
    await keep({ workOrderId: recent?.id ?? null, handled: Boolean(recent) });
    return null;
  }
  if (small === "hello") {
    await keep({ handled: true });
    return reply(sender, phone, "hello", {}, null);
  }

  const places = await db.select({ id: locations.id, name: locations.name, parentId: locations.parentId }).from(locations).where(eq(locations.orgId, orgId));
  const label = (id: string) => {
    const p = places.find((x) => x.id === id)!;
    const parent = p.parentId ? places.find((x) => x.id === p.parentId) : null;
    return parent ? `${parent.name} › ${p.name}` : p.name;
  };

  // a text from a sign is its own problem, like one that starts with NEW
  const fresh = signPlace ? typed : body ? startsNew(body) : null;
  if (recent && fresh === null) {
    const say = { number: String(recent.number) };
    // still to find out where it is: no place set, and they haven't already answered in their own words
    const needsPlace =
      places.length > 0 &&
      !recent.locationId &&
      !(await db.select({ body: workOrderEvents.body }).from(workOrderEvents).where(eq(workOrderEvents.workOrderId, recent.id))).some((e) => e.body?.startsWith(WHERE_NOTE));
    const place = needsPlace && body ? findPlace(body, places) : null;
    if (place) {
      await db
        .update(workOrders)
        .set({ locationId: place.id, photos: [...recent.photos, ...photos] })
        .where(eq(workOrders.id, recent.id));
      await db.insert(workOrderEvents).values({ orgId, workOrderId: recent.id, userId: user?.id ?? null, type: "comment", body: `Location set to ${label(place.id)} by text: "${body.slice(0, 300)}"` });
      await keep({ workOrderId: recent.id, handled: true });
      return reply(sender, phone, "gotPlace", { ...say, place: label(place.id) }, recent.id);
    }
    // someone we asked for a name, answering with it
    const name = !known && !photos.length ? nameFrom(body) : null;
    if (name) {
      await db.insert(schema.smsContacts).values({ orgId, phone, name }).onConflictDoNothing();
      await db.update(workOrders).set({ reporterName: name }).where(eq(workOrders.id, recent.id));
      await db.insert(workOrderEvents).values({ orgId, workOrderId: recent.id, userId: null, type: "comment", body: `Reported by ${name}, who was saved as a contact` });
      await keep({ workOrderId: recent.id, handled: true });
      return reply(sender, phone, needsPlace ? "gotNameAskPlace" : "gotName", { ...say, name: name.split(" ")[0] }, recent.id);
    }
    if (needsPlace && known && body) {
      // their answer to "which building and room?" in their own words
      await db
        .update(workOrders)
        .set({ photos: [...recent.photos, ...photos], description: [recent.description, `Where: ${body}`].filter(Boolean).join("\n\n") })
        .where(eq(workOrders.id, recent.id));
      await db.insert(workOrderEvents).values({ orgId, workOrderId: recent.id, userId: user?.id ?? null, type: "comment", body: `${WHERE_NOTE}"${body.slice(0, 500)}"` });
      await keep({ workOrderId: recent.id, handled: true });
      return reply(sender, phone, "gotPlace", { ...say, place: body.replace(/[.!?]+$/, "").slice(0, 60) }, recent.id);
    }
    await db
      .update(workOrders)
      .set({ photos: [...recent.photos, ...photos], ...(body ? { description: [recent.description, body].filter(Boolean).join("\n\n") } : {}) })
      .where(eq(workOrders.id, recent.id));
    const what = [body ? `"${body.slice(0, 500)}"` : null, photos.length ? `${photos.length} photo${photos.length === 1 ? "" : "s"}` : null].filter(Boolean).join(" with ");
    await db.insert(workOrderEvents).values({ orgId, workOrderId: recent.id, userId: user?.id ?? null, type: "comment", body: `Added by text: ${what}` });
    await keep({ workOrderId: recent.id, handled: true });
    if (!known) {
      // still no name: ask again, but only a couple of times
      const asked = await db.select({ id: smsMessages.id }).from(smsMessages).where(and(eq(smsMessages.workOrderId, recent.id), eq(smsMessages.direction, "out")));
      if (asked.length < 3) return reply(sender, phone, "addedAskName", say, recent.id);
    }
    if (!body) return reply(sender, phone, "photos", { ...say, photos: photos.length === 1 ? "Photo" : `${photos.length} photos` }, recent.id);
    return reply(sender, phone, "added", say, recent.id);
  }

  if (!user) {
    const day = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const today = await db.select({ id: workOrders.id }).from(workOrders).where(and(eq(workOrders.orgId, orgId), mine, eq(workOrders.source, "text"), gt(workOrders.createdAt, day)));
    if (today.length >= STRANGER_DAILY_LIMIT) {
      await keep(); // left unread on the Messages screen for a person to look at
      return null;
    }
  }
  const text = fresh ?? body;
  const { title, description } = text ? titleOf(text) : { title: "Photo sent by text (no description)", description: null };
  const wo = await createWorkOrder({
    orgId,
    title,
    description,
    source: "text",
    createdById: user?.id ?? null,
    ...(user ? {} : { reporterName: known, reporterContact: contactText }),
    locationId: signPlace ?? (text ? (findPlace(text, places)?.id ?? null) : null),
    photos,
    base,
  });
  await keep({ workOrderId: wo.id, handled: true });
  triageSoon(orgId, wo.id, base);
  const values = { number: String(wo.number), title: title.replace(/[.!?…]+$/, "") };
  if (!known) return reply(sender, phone, "askName", values, wo.id);
  if (places.length > 0 && !wo.locationId) return reply(sender, phone, "openedAskPlace", values, wo.id);
  return reply(sender, phone, wo.approvalStatus === "pending" ? "openedWaiting" : "opened", values, wo.id);
}

async function reply(sender: Sender, phone: string, key: TemplateKey, values: Record<string, string | null>, workOrderId: string | null): Promise<string> {
  const db = await getDb();
  const [org] = await db
    .select({ smsName: schema.organizations.smsName, smsTemplates: schema.organizations.smsTemplates })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, sender.orgId));
  const footer = TEMPLATES.find((t) => t.key === key)?.footer ? ` ${FOOTER}` : "";
  const body = `${senderName(org, LEGAL.brand)}: ${templateText(org, key, values)}${footer}`;
  await logSms({ orgId: sender.orgId, direction: "out", phone, body, userId: sender.kind === "staff" ? sender.user.id : null, workOrderId });
  return body;
}

// ---- reading conversations ----

export type Contact = { name: string; kind: "Vendor" | "Staff" | "Client" | "Signed up" | "Contact" | "Unknown number"; canText: boolean; vendorId?: string };

/** Everyone in this organisation with a phone number, by number (digits). */
export async function contacts(orgId: string): Promise<Map<string, Contact>> {
  const db = await getDb();
  const map = new Map<string, Contact>();
  const add = (phone: string | null, c: Contact) => {
    const n = toE164(phone);
    if (n && !map.has(n.slice(1))) map.set(n.slice(1), c);
  };
  for (const v of await db.select().from(vendors).where(and(eq(vendors.orgId, orgId), isNotNull(vendors.phone))))
    add(v.phone, { name: v.name, kind: "Vendor", canText: Boolean(v.smsConsentAt), vendorId: v.id });
  for (const u of await db.select().from(users).where(and(eq(users.orgId, orgId), isNotNull(users.phone))))
    add(u.phone, { name: u.name, kind: u.role === "client" ? "Client" : "Staff", canText: Boolean(u.smsConsentAt) });
  for (const s of await db.select().from(smsSignups).where(eq(smsSignups.orgId, orgId)))
    add(s.phone, { name: s.company ? `${s.name} (${s.company})` : s.name, kind: "Signed up", canText: true });
  // names given to numbers that texted in; they can be answered but aren't texted first
  for (const c of await db.select().from(schema.smsContacts).where(eq(schema.smsContacts.orgId, orgId)))
    add(c.phone, { name: c.company ? `${c.name} (${c.company})` : c.name, kind: "Contact", canText: false });
  return map;
}

export function prettyPhone(digits: string): string {
  const d = digits.replace(/^1/, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : digits;
}

export type ThreadRow = {
  phone: string;
  name: string;
  kind: Contact["kind"];
  /** the last text, or empty when nothing has been sent yet */
  last: string;
  lastOut: boolean;
  lastAuto: boolean;
  at: string | null; // ISO time of the last text
  unread: number;
  job: number | null; // the work order the last text was about
  /** names and job numbers to search by */
  search: string;
};

/** Every conversation for the list on the Messages screen, newest first, then people who can be texted. */
export async function threadList(orgId: string): Promise<ThreadRow[]> {
  const db = await getDb();
  const rows = await db.select().from(smsMessages).where(eq(smsMessages.orgId, orgId)).orderBy(desc(smsMessages.createdAt)).limit(2000);
  const people = await contacts(orgId);
  const jobIds = [...new Set(rows.map((m) => m.workOrderId).filter((x): x is string => !!x))];
  const jobs = jobIds.length ? await db.select({ id: workOrders.id, number: workOrders.number }).from(workOrders).where(inArray(workOrders.id, jobIds)) : [];
  const numberOf = new Map(jobs.map((j) => [j.id, j.number]));
  const threads = new Map<string, ThreadRow & { jobs: Set<number> }>();
  for (const m of rows) {
    let t = threads.get(m.phone);
    if (!t) {
      const who = people.get(m.phone);
      t = {
        phone: m.phone,
        name: who?.name ?? prettyPhone(m.phone),
        kind: who?.kind ?? "Unknown number",
        last: m.body || (m.photos.length ? `${m.photos.length} photo${m.photos.length === 1 ? "" : "s"}` : ""),
        lastOut: m.direction === "out",
        lastAuto: m.direction === "out" && (!m.sentById || !!m.workOrderId),
        at: m.createdAt.toISOString(),
        unread: 0,
        job: m.workOrderId ? (numberOf.get(m.workOrderId) ?? null) : null,
        search: "",
        jobs: new Set(),
      };
      threads.set(m.phone, t);
    }
    if (m.direction === "in" && !m.readAt) t.unread++;
    if (m.workOrderId && numberOf.has(m.workOrderId)) t.jobs.add(numberOf.get(m.workOrderId)!);
  }
  const list: ThreadRow[] = [...threads.values()].map(({ jobs: js, ...t }) => ({
    ...t,
    search: `${t.name} ${t.phone} ${prettyPhone(t.phone)} ${[...js].map((n) => `#${n}`).join(" ")}`.toLowerCase(),
  }));
  for (const [phone, c] of people) {
    if (threads.has(phone) || !c.canText || c.kind === "Signed up" || c.kind === "Contact") continue;
    list.push({ phone, name: c.name, kind: c.kind, last: "", lastOut: false, lastAuto: false, at: null, unread: 0, job: null, search: `${c.name} ${phone} ${prettyPhone(phone)}`.toLowerCase() });
  }
  return list;
}
