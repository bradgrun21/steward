import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { AutoRefresh } from "@/components/auto-refresh";
import { Card, Empty, PageHeader, secondaryButtonClass } from "@/components/ui";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { contacts, prettyPhone } from "@/lib/inbox";
import { smsConfigured } from "@/lib/sms";

export const metadata = { title: "Messages" };

export default async function MessagesPage() {
  const { org } = await requireAdmin();
  const db = await getDb();
  const rows = await db.select().from(schema.smsMessages).where(eq(schema.smsMessages.orgId, org.id)).orderBy(desc(schema.smsMessages.createdAt)).limit(1000);
  const people = await contacts(org.id);
  const threads = new Map<string, { last: (typeof rows)[number]; unread: number }>();
  for (const m of rows) {
    const t = threads.get(m.phone);
    if (!t) threads.set(m.phone, { last: m, unread: m.direction === "in" && !m.readAt ? 1 : 0 });
    else if (m.direction === "in" && !m.readAt) t.unread++;
  }
  const quiet = [...people.entries()].filter(([phone, c]) => c.canText && c.kind !== "Signed up" && !threads.has(phone));
  const number = process.env.TWILIO_PHONE_NUMBER?.replace(/\D/g, "");

  return (
    <>
      <AutoRefresh />
      <PageHeader title="Messages" subtitle={number ? `Texts to and from ${prettyPhone(number)}` : "Text messages"}
        action={
          <Link href="/messages/customize" data-customize className={secondaryButtonClass}>
            Customize messages
          </Link>
        }
      />
      {!smsConfigured() && (
        <p className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Texting isn&apos;t switched on yet. Nothing can be sent or received until the Twilio settings are added.
        </p>
      )}
      {threads.size === 0 ? (
        <Empty title="No messages yet">Texts you send to vendors, and anything texted to your number, show up here.</Empty>
      ) : (
        <Card className="divide-y divide-slate-100 overflow-hidden">
          {[...threads.entries()].map(([phone, t]) => {
            const who = people.get(phone);
            return (
              <Link key={phone} href={`/messages/${phone}`} data-thread={phone} data-unread={t.unread || undefined} className="flex items-start justify-between gap-3 px-4 py-3.5 hover:bg-slate-50">
                <span className="min-w-0">
                  <span className={`block truncate ${t.unread ? "font-bold text-slate-900" : "font-semibold text-slate-800"}`}>
                    {who?.name ?? prettyPhone(phone)} <span className="text-xs font-normal text-slate-500">· {who?.kind ?? "Unknown number"}</span>
                  </span>
                  <span className={`block truncate text-sm ${t.unread ? "font-medium text-slate-800" : "text-slate-500"}`}>
                    {t.last.direction === "out" ? "You: " : ""}
                    {t.last.body || (t.last.photos.length ? `${t.last.photos.length} photo${t.last.photos.length === 1 ? "" : "s"}` : "")}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 text-xs text-slate-500">
                  {formatDateTime(t.last.createdAt, org.timezone)}
                  {t.unread > 0 && <span className="rounded-full bg-brand px-2 py-0.5 font-semibold text-white">{t.unread} new</span>}
                </span>
              </Link>
            );
          })}
        </Card>
      )}
      {quiet.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 font-semibold text-slate-900">Start a conversation</h2>
          <p className="mb-2 text-sm text-slate-600">People who agreed to get texts and haven&apos;t been texted yet.</p>
          <div className="flex flex-wrap gap-2">
            {quiet.map(([phone, c]) => (
              <Link key={phone} href={`/messages/${phone}`} className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                {c.name}
              </Link>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
