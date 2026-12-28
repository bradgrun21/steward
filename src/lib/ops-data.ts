import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, max, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";
import { ACTIVE_STATUSES, PRIORITIES } from "./constants";
import { todayIn } from "./dates";
import { smsConfigured, toE164 } from "./sms";
import { emailConfigured } from "./notify";
import { LEGAL } from "./legal";
import { senderName } from "./sms-templates";
import { advise, type OpsInput } from "./ops-advice";
import { facilitiesDirectory } from "./facilities-team";

const { organizations, workOrders: w, workOrderEvents: ev, vendors, users, assets, pmTasks } = schema;

export type Coordinator = "facilities" | "vendor";
export type Route = {
  id: string;
  role: Coordinator;
  label?: string;
  name: string;
  recipient: string;
  channel: "email" | "sms";
  from: string;
  configured: boolean;
  vendorId: string | null;
  userId: string | null;
};

// Only call after verifying ownerScope. Reads across the owner's portfolio, but joins,
// contact choices and asset history must all stay within the individual job's org.
export async function readOrders(db: DB, id?: string) {
  const active = and(inArray(w.status, ACTIVE_STATUSES), isNull(w.asanaItemId), id ? eq(w.id, id) : undefined);
  const orders = await db
    .select({
      id: w.id,
      orgId: w.orgId,
      org: organizations.name,
      tz: organizations.timezone,
      smsName: organizations.smsName,
      number: w.number,
      title: w.title,
      description: w.description,
      status: w.status,
      priority: w.priority,
      approval: w.approvalStatus,
      createdBy: w.createdById,
      source: w.source,
      contact: w.reporterContact,
      consent: w.reporterSmsConsent,
      assignedTo: w.assignedToId,
      pmVendor: pmTasks.vendorId,
      reporter: w.reporterName,
      email: w.reporterEmail,
      category: w.category,
      locationId: w.locationId,
      assetId: w.assetId,
      asset: assets.name,
      assetLocation: assets.locationId,
      warranty: assets.warrantyExpires,
      vendorId: w.vendorId,
      vendorStatus: w.vendorStatus,
      dispatchedAt: w.dispatchedAt,
      due: w.dueDate,
      scheduledFor: w.scheduledFor,
      nte: w.nte,
      invoice: sql<boolean>`(${w.invoiceAmount} is not null or ${w.invoiceCents} is not null or exists (
        select 1 from ${schema.documents} where ${schema.documents.workOrderId} = ${w.id}
          and ${schema.documents.orgId} = ${w.orgId} and ${schema.documents.kind} = 'invoice'))`,
      createdAt: w.createdAt,
      reminderDays: w.reminderDays,
      reminderSentAt: w.reminderSentAt,
    })
    .from(w)
    .innerJoin(organizations, eq(w.orgId, organizations.id))
    .leftJoin(pmTasks, and(eq(pmTasks.id, w.pmTaskId), eq(pmTasks.orgId, w.orgId)))
    .leftJoin(assets, and(eq(assets.id, w.assetId), eq(assets.orgId, w.orgId)))
    .where(active)
    .orderBy(desc(w.createdAt));
  if (!orders.length) return [];
  const orgs = [...new Set(orders.map((o) => o.orgId))];
  const creators = orders.flatMap((o) => (o.createdBy ? [o.createdBy] : []));
  const units = orders.flatMap((o) => (o.assetId ? [o.assetId] : []));
  const { jobTechs: tech, vendorContacts: contact, contractorReplies: reply } = schema;
  const [directory, people, suppliers, repairs, activity, technicians, updates] = await Promise.all([
    facilitiesDirectory(db, orgs),
    db
      .select({
        id: users.id,
        org: users.orgId,
        name: users.name,
        email: users.email,
        phone: users.phone,
        consent: users.smsConsentAt,
      })
      .from(users)
      .where(and(inArray(users.id, creators), eq(users.active, true), inArray(users.orgId, orgs))),
    db
      .select({
        id: vendors.id,
        org: vendors.orgId,
        name: vendors.name,
        phone: vendors.phone,
        email: vendors.email,
        consent: vendors.smsConsentAt,
        trades: vendors.trades,
        sites: vendors.siteIds,
        preferred: vendors.preferred,
      })
      .from(vendors)
      .where(and(inArray(vendors.orgId, orgs), eq(vendors.active, true)))
      .orderBy(desc(vendors.preferred), asc(vendors.name), asc(vendors.id)),
    db
      .select({
        unit: w.assetId,
        org: w.orgId,
        count: sql<number>`count(*)`.mapWith(Number),
        last: max(w.completedAt),
      })
      .from(w)
      .where(
        and(
          inArray(w.assetId, units),
          inArray(w.orgId, orgs),
          eq(w.status, "done"),
          isNull(w.pmTaskId),
          isNull(w.asanaItemId),
        ),
      )
      .groupBy(w.orgId, w.assetId),
    db
      .select({ id: ev.workOrderId, at: max(ev.createdAt), count: sql<number>`count(*)`.mapWith(Number) })
      .from(ev)
      .innerJoin(w, and(eq(w.id, ev.workOrderId), eq(w.orgId, ev.orgId)))
      .where(active)
      .groupBy(ev.workOrderId),
    // The current technician must be on this job, have actually replied,
    // and still have consent on the same vendor's active contact record.
    db
      .selectDistinct({
        id: tech.id,
        org: tech.orgId,
        wo: tech.workOrderId,
        vendor: tech.vendorId,
        name: tech.name,
        phone: tech.phone,
        contactPhone: contact.phone,
        listed: tech.createdAt,
      })
      .from(tech)
      .innerJoin(
        reply,
        and(
          eq(reply.orgId, tech.orgId),
          eq(reply.workOrderId, tech.workOrderId),
          eq(reply.vendorId, tech.vendorId),
          eq(reply.techId, tech.id),
          sql`${reply.phone} = '+' || ${tech.phone}`,
        ),
      )
      .innerJoin(
        contact,
        and(eq(contact.orgId, tech.orgId), eq(contact.vendorId, tech.vendorId), isNotNull(contact.textOkAt)),
      )
      .where(
        and(
          inArray(
            tech.workOrderId,
            orders.map((o) => o.id),
          ),
          gte(tech.createdAt, new Date(Date.now() - 21 * 86400000)),
        ),
      ),
    // A matched text can arrive without changing the work-order fields. Marking
    // it reviewed does not change the evidence behind an existing preview.
    db.select({ id: w.id, count: sql<number>`count(*)`.mapWith(Number), latest: max(reply.receivedAt) })
      .from(reply)
      .innerJoin(w, and(eq(w.id, reply.workOrderId), eq(w.orgId, reply.orgId)))
      .where(active)
      .groupBy(w.id),
  ]);
  const replies = new Map(updates.map((row) => [row.id, row]));
  const recent = new Map(activity.map((a) => [a.id, a]));
  return orders
    .map((o) => {
      const routes: Route[] = [];
      const { site, path } = directory.location(o.orgId, o.locationId ?? o.assetLocation);
      const add = (
        role: Coordinator,
        key: string,
        name: string,
        email: string | null,
        phone: string | null,
        contactId: string | null,
        label?: string,
      ) => {
        const common = {
          role,
          name,
          ...(label ? { label } : {}),
          vendorId: role === "vendor" ? contactId : null,
          userId: role === "facilities" ? contactId : null,
        };
        const address = z.email().safeParse(email?.trim());
        if (address.success)
          routes.push({
            ...common,
            id: key + ":email",
            recipient: address.data,
            channel: "email",
            from: process.env.EMAIL_FROM?.trim() || "",
            configured: emailConfigured(),
          });
        const number = toE164(phone);
        if (number && (role !== "facilities" || !routes.some((r) => r.role === role && r.recipient === number)))
          routes.push({
            ...common,
            id: key + ":sms",
            recipient: number,
            channel: "sms",
            from: toE164(process.env.TWILIO_PHONE_NUMBER) || "",
            configured: smsConfigured() && !!toE164(process.env.TWILIO_PHONE_NUMBER),
          });
      };
      const creator = people.find((u) => u.id === o.createdBy && u.org === o.orgId);
      const publicContact = o.source === "public" ? o.contact?.trim() : null;
      const reporterEmail = o.email || (publicContact?.includes("@") ? publicContact : null);
      const reporterPhone =
        o.consent && publicContact && /^[+() .0-9-]+$/.test(publicContact) ? publicContact : null;
      if (reporterEmail || reporterPhone)
        add("facilities", "reporter", o.reporter || "Reporter", reporterEmail, reporterPhone, null, "Reported by");
      if (creator && !publicContact && (!o.email || o.email.toLowerCase() === creator.email.toLowerCase())) {
        add(
          "facilities",
          creator.id,
          creator.name,
          o.email ? null : creator.email,
          creator.consent ? creator.phone : null,
          creator.id,
          "Reported by",
        );
      }
      for (const contact of directory.routes(o.orgId, site, o.assignedTo)) {
        add("facilities", "team:" + contact.id, contact.name, null, contact.phone, contact.id, contact.label);
      }
      const available = suppliers.filter((v) => v.org === o.orgId);
      const assigned = available.find((v) => v.id === o.vendorId);
      const scheduled = available.find((v) => v.id === o.pmVendor);
      const matches =
        o.vendorId && o.vendorStatus !== "declined"
          ? assigned
            ? [assigned]
            : []
          : !o.vendorId && scheduled
            ? [scheduled]
            : available.filter(
                (v) =>
                  v.id !== o.vendorId &&
                  o.category &&
                  v.trades.includes(o.category) &&
                  (!v.sites.length || (site && v.sites.includes(site))),
              );
      const hold = o.approval === "pending" || o.approval === "rejected" || o.status === "on_hold";
      if (!hold) for (const v of matches) add("vendor", v.id, v.name, v.email, v.consent ? v.phone : null, v.id);
      if (!hold && assigned && o.vendorStatus !== "declined") {
        for (const t of technicians) {
          if (
            t.org !== o.orgId ||
            t.vendor !== assigned.id ||
            t.wo !== o.id ||
            !t.phone ||
            (o.dispatchedAt && t.listed < o.dispatchedAt) ||
            toE164(t.contactPhone) !== "+" + t.phone ||
            routes.some((r) => r.role === "vendor" && r.recipient === "+" + t.phone)
          )
            continue;
          add("vendor", "tech:" + t.id, t.name + " · " + assigned.name, null, t.phone, assigned.id);
        }
      }
      const history = repairs.find((h) => h.unit === o.assetId && h.org === o.orgId);
      const input: OpsInput = {
        number: o.number,
        title: o.title,
        description: o.description ?? "",
        priority: o.priority,
        status: o.status,
        approvalStatus: o.approval,
        location: path.join(" / "),
        trade: o.category ?? "",
        asset: o.asset ?? "",
        warranty: o.warranty,
        previousRepairs: history?.count ?? 0,
        lastRepair: history?.last ? history.last.toLocaleDateString("en-CA", { timeZone: o.tz }) : null,
        vendorStatus: o.vendorStatus,
        assigned: !!o.vendorId,
        scheduledFor: o.scheduledFor,
        dispatchedAt: o.dispatchedAt?.toISOString() ?? null,
        dueDate: o.due,
        nte: o.nte,
        today: todayIn(o.tz),
      };
      const updated = recent.get(o.id);
      const messages = replies.get(o.id);
      const stamp = createHash("sha256")
        .update(JSON.stringify([o, path, updated, history, ...(messages ? [messages] : [])]))
        .digest("hex");
      const reminder =
        !o.reminderSentAt &&
        o.reminderDays !== null &&
        !!o.vendorId &&
        ["sent", "accepted"].includes(o.vendorStatus ?? "")
          ? (o.scheduledFor ?? o.due)?.slice(0, 10)
          : null;
      return {
        id: o.id,
        orgId: o.orgId,
        org: o.org,
        siteId: site,
        stamp,
        timeZone: o.tz,
        invoice: o.invoice,
        vendorId: o.vendorId,
        dispatchedAt: o.dispatchedAt?.toISOString() ?? null,
        input,
        routes,
        advice: advise(input),
        scheduledVendor: scheduled?.name ?? null,
        brand: senderName({ smsName: o.smsName, smsTemplates: {} }, LEGAL.brand),
        vendor: assigned?.name ?? null,
        matches: matches.map((v) => v.name),
        hold,
        lastChange: (updated?.at ?? o.createdAt).toISOString(),
        reminder: reminder ? { visit: reminder, days: o.reminderDays! } : null,
      };
    })
    .sort(
      (a, b) =>
        PRIORITIES.indexOf(b.input.priority as (typeof PRIORITIES)[number]) -
        PRIORITIES.indexOf(a.input.priority as (typeof PRIORITIES)[number]),
    );
}
export type OpsOrder = Awaited<ReturnType<typeof readOrders>>[number];
