import { automaticVendorSends } from "@/lib/vendor-switch";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { addPhotosToJob, removeContact, saveContact } from "@/app/actions/messages";
import { ActionForm, Submit } from "@/components/action-form";
import { MarkRead } from "@/components/mark-read";
import { ReplyBox } from "@/components/reply-box";
import { Icon } from "@/components/icon";
import { MessageHistory, ThreadDetails } from "./thread-view";
import { StatusBadge, inputClass, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { addDays, formatDate, formatSchedule, todayIn } from "@/lib/dates";
import { vendorLink } from "@/lib/dispatch";
import { contacts, prettyPhone } from "@/lib/inbox";
import { ownerScope } from "@/lib/owner-scope";
import { visitDate } from "@/lib/reminders";

export const metadata = { title: "Messages" };

const { smsMessages, workOrders, users, vendors, contractorReplies } = schema;

const small = `${secondaryButtonClass} !px-3 !py-1.5`;
const heading = "text-xs font-semibold uppercase tracking-wide text-slate-500";

export default async function ThreadPage({ params }: { params: Promise<{ phone: string }> }) {
  const session = await requireAdmin();
  const { org } = session;
  const { phone } = await params;
  if (!/^1\d{10}$/.test(phone)) notFound();
  const db = await getDb();
  const who = (await contacts(org.id)).get(phone);
  const rows = (await db
    .select()
    .from(smsMessages)
    .where(and(eq(smsMessages.orgId, org.id), eq(smsMessages.phone, phone)))
    .orderBy(desc(smsMessages.createdAt), desc(smsMessages.id))
    .limit(500)).reverse();
  if (!rows.length && !who) notFound();
  const unread = rows.filter((m) => m.direction === "in" && !m.readAt).length;
  const [vendor] = who?.vendorId ? await db.select().from(vendors).where(and(eq(vendors.id, who.vendorId), eq(vendors.orgId, org.id))) : [];
  const staffId = rows.find((m) => m.userId)?.userId ?? null;
  const [saved] = !who || who.kind === "Contact" ? await db.select().from(schema.smsContacts).where(and(eq(schema.smsContacts.orgId, org.id), eq(schema.smsContacts.phone, phone))) : [];

  // jobs this conversation touches: ones a text was about, plus this vendor's open jobs
  const woIds = [...new Set(rows.map((m) => m.workOrderId).filter((x): x is string => !!x))];
  const linked =
    woIds.length || vendor
      ? await db
          .select()
          .from(workOrders)
          .where(
            and(
              eq(workOrders.orgId, org.id),
              or(woIds.length ? inArray(workOrders.id, woIds) : undefined, vendor ? and(eq(workOrders.vendorId, vendor.id), inArray(workOrders.status, ACTIVE_STATUSES)) : undefined),
            ),
          )
          .orderBy(desc(workOrders.createdAt))
          .limit(40)
      : [];
  const open = linked.filter((w) => (ACTIVE_STATUSES as readonly string[]).includes(w.status));
  const jobs = [...open, ...linked.filter((w) => !open.includes(w))].slice(0, 6);
  const owner = await ownerScope(session, db);
  const replies = contractorReplies;
  const recentIds = rows.flatMap((m) => m.direction === "in" && m.providerId ? [m.providerId] : []);
  // A held reply is not part of any client thread until the owner matches it.
  // Label only the exact text that was recorded as a facilities response.
  const [held, evidence] = owner ? await Promise.all([
    db.$count(replies, and(eq(replies.phone, "+" + phone), isNull(replies.workOrderId), isNull(replies.reviewedAt))),
    recentIds.length
      ? db.select({ id: replies.providerId, order: replies.workOrderId, status: replies.verification }).from(replies).where(and(
          eq(replies.orgId, org.id), eq(replies.phone, "+" + phone),
          isNotNull(replies.verification), inArray(replies.providerId, recentIds),
        ))
      : [],
  ]) : [0, []] as const;
  const verifications = new Map(evidence.map((e) => [e.id, e]));
  function resultFor(m?: (typeof rows)[number]) {
    if (!m?.workOrderId || !m.providerId || m.direction !== "in") return;
    const record = verifications.get(m.providerId);
    return record?.order === m.workOrderId ? record.status : undefined;
  }
  const lastReply = rows.findLast((m) => m.direction === "in");
  const reviews = owner ? open.filter((w) => !w.asanaItemId) : [];
  reviews.sort((a, b) => Number(b.id === lastReply?.workOrderId) - Number(a.id === lastReply?.workOrderId));
  const reviewFirst = !!held || reviews.length > 0;
  const senderIds = [...new Set(rows.map((m) => m.sentById).filter((x): x is string => !!x))];
  const senders = senderIds.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, senderIds)) : [];
  const canText = Boolean(who?.canText) || rows.some((m) => m.direction === "in");
  const name = who?.name ?? prettyPhone(phone);
  const first = name.split(/[\s(]/)[0];

  // vendor figures
  const [lastBill] = vendor
    ? await db
        .select({ amount: workOrders.invoiceAmount, date: workOrders.invoiceDate })
        .from(workOrders)
        .where(and(eq(workOrders.orgId, org.id), eq(workOrders.vendorId, vendor.id), isNotNull(workOrders.invoiceAmount)))
        .orderBy(desc(workOrders.invoiceDate), desc(workOrders.createdAt))
        .limit(1)
    : [];
  const gaps: number[] = [];
  for (let i = 0; i < rows.length - 1; i++) {
    if (rows[i].direction !== "out" || rows[i].failed || rows[i + 1].direction !== "in") continue;
    const mins = (rows[i + 1].createdAt.getTime() - rows[i].createdAt.getTime()) / 60000;
    if (mins <= 24 * 60) gaps.push(mins);
  }
  const avg = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  const avgLabel = avg == null ? null : avg < 1 ? "under a minute" : avg < 90 ? `${Math.round(avg)} min` : `${Math.round(avg / 60)} hr`;

  // Planned reminders for this vendor.
  const today = todayIn(org.timezone);
  const coming = vendor?.smsConsentAt
    ? open
        .filter((w) => w.vendorId === vendor.id && w.reminderDays != null && !w.reminderSentAt && (w.vendorStatus === "sent" || w.vendorStatus === "accepted"))
        .map((w) => ({ w, visit: visitDate(w) }))
        .filter((x): x is { w: (typeof open)[number]; visit: string } => !!x.visit && x.visit >= addDays(today, -1))
        .map(({ w, visit }) => ({ w, on: addDays(visit, -w.reminderDays!) }))
    : [];

  // one-tap starters
  const quick: { label: string; text: string }[] = [];
  if (canText && vendor && !reviewFirst && !resultFor(lastReply)) {
    const base = await baseUrl();
    const current = open.find((w) => w.vendorId === vendor.id && w.vendorToken);
    if (current) quick.push({ label: "Send job link", text: `Here is the link for work order #${current.number}: ${vendorLink(base, current.vendorToken!)}` });
    const done = linked.find((w) => w.vendorId === vendor.id && w.vendorStatus === "completed" && w.invoiceAmount == null);
    quick.push({ label: "Ask for invoice", text: `Thanks for the work${done ? ` on work order #${done.number}` : ""}. Could you send the invoice when you get a chance?` });
    const visit = open.find((w) => w.vendorId === vendor.id && w.scheduledFor);
    quick.push({ label: "Running late?", text: `Checking in${visit ? ` on work order #${visit.number}` : ""}. Are you still on schedule?` });
  }
  const lastIn = [...rows].reverse().find((m) => m.direction === "in" && m.body);
  const newJob = `/work-orders/new?${new URLSearchParams({ title: (lastIn?.body ?? "").split("\n")[0].slice(0, 200), from: phone })}`;

  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: org.timezone });
  const dayLabel = (d: Date) =>
    day(d) === today ? "Today" : day(d) === addDays(today, -1) ? "Yesterday" : d.toLocaleDateString("en-US", { timeZone: org.timezone, weekday: "short", month: "short", day: "numeric" });
  const time = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: org.timezone, hour: "numeric", minute: "2-digit" });

  return (
    <div key={phone} className="min-h-0 min-w-0" data-conversation>
      <MarkRead phone={phone} count={unread} />
      <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2 border-b border-slate-200 px-2 py-2 lg:px-4">
        <Link href="/messages" aria-label="All messages" className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-soft text-brand lg:hidden">
          <Icon name="down" className="size-6 rotate-90" />
        </Link>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-bold text-slate-900">
            {name}
            {vendor?.contactName ? ` · ${vendor.contactName}` : ""}
          </h2>
          <p className="truncate text-xs text-slate-600 sm:text-sm">
            {[prettyPhone(phone), vendor ? vendor.trades.slice(0, 2).join(", ") || "Vendor" : (who?.kind ?? "Unknown number"), vendor?.preferred ? "preferred vendor" : null].filter(Boolean).join(" · ")}
          </p>
        </div>
        <a href={`tel:+${phone}`} className={`${small} min-h-10`}>Call</a>
        {vendor && (
          <Link href={`/vendors/${vendor.id}`} className={`${small} max-xl:hidden`}>Open vendor</Link>
        )}
      </div>
      <div data-chat className="flex min-h-0 min-w-0 flex-col">
        <MessageHistory latestId={rows.at(-1)?.id}>
          <ol className="space-y-2">
            {rows.map((m, i) => {
              const wo = linked.find((w) => w.id === m.workOrderId);
              const out = m.direction === "out";
              const verification = resultFor(m);
              // Work-order messages include owner-approved drafts. A job link doesn't prove automation.
              const steward = out && (!m.sentById || !!m.workOrderId);
              const newDay = i === 0 || day(rows[i - 1].createdAt) !== day(m.createdAt);
              const canAdd = !out && wo && m.photos.length > 0 && m.photos.some((p) => !wo.photos.includes(p));
              return (
                <li key={m.id}>
                  {newDay && <p className="mb-3 text-center text-xs font-medium text-slate-500">{dayLabel(m.createdAt)}</p>}
                  <div data-msg={m.direction} data-steward={steward || undefined} className={`flex ${out ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`min-w-0 max-w-[86%] rounded-2xl px-3 py-2 text-sm sm:max-w-[80%] ${
                        steward ? "border border-emerald-600/40 bg-emerald-50 text-emerald-950" : out ? "bg-brand text-white" : "border border-slate-200 bg-white text-slate-900"
                      }`}
                    >
                      {verification && (
                        <p className={`mb-1 text-xs font-semibold ${verification === "verified" ? "text-brand" : "text-amber-900"}`}>
                          {verification === "verified" ? "Facilities verified completion" : "Facilities reported an unresolved issue"}
                        </p>
                      )}
                      {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                      {m.photos.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {m.photos.map((p) => (
                            <a key={p} href={`/files/${p}`} target="_blank">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={`/files/${p}`} alt="Texted photo" className="h-24 w-24 rounded-lg object-cover" />
                            </a>
                          ))}
                        </div>
                      )}
                      <p className={`mt-1 text-xs ${steward ? "text-emerald-900/80" : out ? "text-white/85" : "text-slate-500"}`}>
                        {steward ? "Steward · " : out ? `${senders.find((s) => s.id === m.sentById)?.name ?? "Staff"} · ` : ""}
                        {time(m.createdAt)}
                        {out && !m.failed && " · Sent"}
                        {wo && (
                          <>
                            {" · "}
                            <Link href={`/work-orders/${wo.id}`} className="underline">
                              job #{wo.number}
                            </Link>
                          </>
                        )}
                        {m.failed && <strong className="ml-1 rounded bg-white px-1 text-red-700">Not delivered</strong>}
                        {m.failed && m.error && <span className="mt-1 block rounded bg-white px-1.5 py-1 text-red-800">{m.error}</span>}
                      </p>
                    </div>
                  </div>
                  {canAdd && (
                    <ActionForm action={addPhotosToJob.bind(null, m.id)} className="mx-auto mt-2 w-fit rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-sm text-slate-700">
                      <span className="mr-3">
                        {m.photos.length} photo{m.photos.length === 1 ? "" : "s"} received
                      </span>
                      <Submit className="!px-3 !py-1.5">Add to job #{wo.number}</Submit>
                    </ActionForm>
                  )}
                </li>
              );
            })}
          </ol>
          {rows.length === 0 && <p className="py-8 text-center text-sm text-slate-500">No messages with {name} yet.</p>}
        </MessageHistory>

        {reviewFirst && (
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-t border-slate-200 px-2 py-1">
            {!!held && (
              <Link href="/messages/approvals" prefetch={false} className="shrink-0 rounded-lg bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-900">
                {held === 1 ? "One text needs" : `${held} texts need`} a match · Review privately →
              </Link>
            )}
            {reviews.map((work) => (
              <Link
                key={work.id}
                href={`/messages/approvals?order=${work.id}`}
                prefetch={false}
                className="flex min-h-11 max-w-full shrink-0 items-center gap-2 rounded-lg bg-brand-soft px-3 text-sm hover:bg-emerald-100"
              >
                <strong className="shrink-0 text-brand">Review #{work.number}</strong>
                <span className="truncate text-slate-700">{work.title}</span>
                <span aria-hidden className="ml-auto text-brand">→</span>
              </Link>
            ))}
          </div>
        )}
        {canText && reviewFirst ? (
          <details className="max-h-[50%] shrink-0 overflow-y-auto border-t border-slate-200">
            <summary className="px-4 py-2.5 text-sm font-medium text-slate-700">Write a manual text</summary>
            <ReplyBox phone={phone} name={first} quick={quick} />
          </details>
        ) : canText ? (
          <ReplyBox phone={phone} name={first} quick={quick} />
        ) : (
          <p className="border-t border-slate-200 bg-slate-100 px-4 py-3 text-sm text-slate-600">{name} hasn&apos;t agreed to get texts, so you can&apos;t text them from here.</p>
        )}
      </div>

      <ThreadDetails>
        <div className="space-y-2 xl:hidden">
          <h3 className="font-semibold">{name}{vendor?.contactName ? ` · ${vendor.contactName}` : ""}</h3>
          {vendor && <Link href={`/vendors/${vendor.id}`} className={small}>Open vendor</Link>}
        </div>
        <section>
          <h3 className={heading}>Linked jobs</h3>
          <div className="mt-2 space-y-2">
            {jobs.map((w) => (
              <Link key={w.id} href={`/work-orders/${w.id}`} data-job={w.number} className="block rounded-xl border border-slate-200 p-3 hover:bg-slate-50">
                <span className="block font-semibold text-slate-900">
                  #{w.number} {w.title}
                </span>
                {(w.scheduledFor || w.dueDate) && (
                  <span className="block text-sm text-slate-600">{w.scheduledFor ? `Scheduled ${formatSchedule(w.scheduledFor)}` : `Due ${formatDate(w.dueDate)}`}</span>
                )}
                <span className="mt-1.5 block">
                  <StatusBadge status={w.status} />
                </span>
              </Link>
            ))}
            {jobs.length === 0 && <p className="text-sm text-slate-500">No work orders linked to this conversation yet.</p>}
            <Link href={newJob} data-new-job className={`${secondaryButtonClass} w-full`}>
              + New work order from this chat
            </Link>
          </div>
        </section>

        {vendor && (
          <section>
            <h3 className={heading}>Vendor</h3>
            <dl className="mt-2 space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-600">Open jobs</dt>
                <dd className="font-medium text-slate-900">{open.filter((w) => w.vendorId === vendor.id).length}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Usual reply time</dt>
                <dd className="font-medium text-slate-900">{avgLabel ?? "Not enough texts yet"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Last invoice</dt>
                <dd className="font-medium text-slate-900">{lastBill?.amount != null ? `$${lastBill.amount.toLocaleString("en-US")}` : "None yet"}</dd>
              </div>
            </dl>
          </section>
        )}

        {vendor && (
          <section>
            <h3 className={heading}>{automaticVendorSends ? "Upcoming automatic texts" : "Planned reminders"}</h3>
            {!automaticVendorSends && coming.length > 0 && (
              <Link href="/messages/scheduled" className="st-link text-sm">Review and send manually ›</Link>
            )}
            <div className="mt-2 space-y-2">
              {coming.map(({ w, on }) => (
                <div key={w.id} className="rounded-xl border border-slate-200 p-3">
                  <p className="font-semibold text-slate-900">Visit reminder</p>
                  <p className="text-sm text-slate-600">
                    {on <= today ? "Today" : formatDate(on)} · job #{w.number}
                  </p>
                </div>
              ))}
              {coming.length === 0 && <p className="text-sm text-slate-500">{vendor.smsConsentAt ? "None scheduled." : "This vendor hasn't agreed to texts."}</p>}
            </div>
          </section>
        )}

        {!vendor && staffId && <p className="text-sm text-slate-600">Staff member. Problems they text in become work orders automatically.</p>}
        {(!who || who.kind === "Contact") && (
          <section data-contact>
            <h3 className={heading}>{saved ? "Contact" : "Who is this?"}</h3>
            {!saved && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">This number isn&apos;t a vendor or staff member. Give it a name so you recognise it next time.</p>}
            <ActionForm key={saved?.id ?? "new"} action={saveContact.bind(null, phone)} className="mt-2 space-y-2">
              <input name="name" required maxLength={80} defaultValue={saved?.name ?? ""} placeholder="Name" aria-label="Name" className={inputClass} />
              <input name="company" maxLength={80} defaultValue={saved?.company ?? ""} placeholder="Company (optional)" aria-label="Company" className={inputClass} />
              <input name="note" maxLength={300} defaultValue={saved?.note ?? ""} placeholder="Note (optional)" aria-label="Note" className={inputClass} />
              <Submit variant="secondary" className="w-full">{saved ? "Save changes" : "Save contact"}</Submit>
            </ActionForm>
            {saved && (
              <ActionForm action={removeContact.bind(null, phone)} className="mt-1 text-right">
                <Submit variant="link-danger" confirm="Remove this contact? The texts are kept.">Remove contact</Submit>
              </ActionForm>
            )}
            <p className="mt-3 text-sm text-slate-600">
              Doing work for you?{" "}
              <Link href={`/vendors/new?${new URLSearchParams({ phone: prettyPhone(phone), name: saved?.company ?? saved?.name ?? "" })}`} className="font-medium text-brand hover:underline">
                Add them as a vendor
              </Link>{" "}
              instead, so jobs link here.
            </p>
          </section>
        )}
      </ThreadDetails>
    </div>
  );
}
