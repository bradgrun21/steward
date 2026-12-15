import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { sendReply } from "@/app/actions/messages";
import { ActionForm, Submit } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { MarkRead } from "@/components/mark-read";
import { PageHeader, inputClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { contacts, prettyPhone } from "@/lib/inbox";

export const metadata = { title: "Messages" };

const { smsMessages, workOrders, users } = schema;

export default async function ThreadPage({ params }: { params: Promise<{ phone: string }> }) {
  const { org } = await requireAdmin();
  const { phone } = await params;
  if (!/^1\d{10}$/.test(phone)) notFound();
  const db = await getDb();
  const who = (await contacts(org.id)).get(phone);
  const rows = await db.select().from(smsMessages).where(and(eq(smsMessages.orgId, org.id), eq(smsMessages.phone, phone))).orderBy(asc(smsMessages.createdAt)).limit(500);
  if (!rows.length && !who) notFound();
  const unread = rows.filter((m) => m.direction === "in" && !m.readAt).length;
  const woIds = [...new Set(rows.map((m) => m.workOrderId).filter((x): x is string => !!x))];
  const wos = woIds.length ? await db.select({ id: workOrders.id, number: workOrders.number, title: workOrders.title }).from(workOrders).where(inArray(workOrders.id, woIds)) : [];
  const senderIds = [...new Set(rows.map((m) => m.sentById).filter((x): x is string => !!x))];
  const senders = senderIds.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, senderIds)) : [];
  const canText = Boolean(who?.canText) || rows.some((m) => m.direction === "in");

  return (
    <>
      <AutoRefresh seconds={15} />
      <MarkRead phone={phone} count={unread} />
      <PageHeader
        title={who?.name ?? prettyPhone(phone)}
        subtitle={`${who?.kind ?? "Unknown number"} · ${prettyPhone(phone)}`}
        back={{ href: "/messages", label: "Messages" }}
        action={who?.vendorId ? <Link href={`/vendors/${who.vendorId}`} className="text-sm font-medium text-brand hover:underline">Vendor page</Link> : undefined}
      />
      <div className="mx-auto max-w-2xl">
        <ol className="space-y-3">
          {rows.map((m) => {
            const wo = wos.find((w) => w.id === m.workOrderId);
            const out = m.direction === "out";
            return (
              <li key={m.id} data-msg={m.direction} className={`flex ${out ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${out ? "bg-brand text-white" : "border border-slate-200 bg-white text-slate-900"}`}>
                  {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                  {m.photos.length > 0 && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      {m.photos.map((p) => (
                        <a key={p} href={`/files/${p}`} target="_blank">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`/files/${p}`} alt="Texted photo" className="aspect-square w-full rounded-lg object-cover" />
                        </a>
                      ))}
                    </div>
                  )}
                  <p className={`mt-1 text-xs ${out ? "text-white/80" : "text-slate-500"}`}>
                    {formatDateTime(m.createdAt, org.timezone)}
                    {out && (m.sentById ? ` · ${senders.find((s) => s.id === m.sentById)?.name ?? "Staff"}` : " · Automatic")}
                    {m.failed && <strong className="ml-1 rounded bg-white px-1 text-red-700">Not delivered</strong>}
                    {m.failed && m.error && <span className="mt-1 block rounded bg-white px-1.5 py-1 text-red-800">{m.error}</span>}
                    {wo && (
                      <>
                        {" · "}
                        <Link href={`/work-orders/${wo.id}`} className="underline">Work order #{wo.number}</Link>
                      </>
                    )}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
        {rows.length === 0 && <p className="text-sm text-slate-500">No messages with {who?.name} yet.</p>}
        {canText ? (
          <ActionForm action={sendReply.bind(null, phone)} className="mt-5">
            <label className="block text-sm font-medium text-slate-700">
              Message
              <textarea name="body" required maxLength={1000} rows={3} className={`${inputClass} mt-1`} placeholder="Type a text message. Links are fine." />
            </label>
            <p className="mt-1 text-xs text-slate-500">Job messages only. Don&apos;t text door or alarm codes.</p>
            <Submit className="mt-2">Send text</Submit>
          </ActionForm>
        ) : (
          <p className="mt-5 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600">
            {who?.name ?? "This person"} hasn&apos;t agreed to get texts, so you can&apos;t text them from here.
          </p>
        )}
      </div>
    </>
  );
}
