import { automaticVendorSends } from "@/lib/vendor-switch";
import { eventsEnabled } from "@/lib/events-switch";
import Link from "next/link";
import { Card, Empty, Segmented, Tag, secondaryButtonClass } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { dayLabel } from "@/lib/cleaning";
import { todayIn, addDays } from "@/lib/dates";
import { hourLabel, scheduledMessages, type Scheduled } from "@/lib/scheduled";
import { ScheduledText } from "./scheduled-text";
import { ScheduledEmail } from "./scheduled-email";
import { ScheduleFeedback } from "./send-confirmation";

export const metadata = { title: "Scheduled messages" };
export const dynamic = "force-dynamic";

const KIND_HELP: Record<Scheduled["kind"], string> = {
  "Vendor reminder": "Choose the reminder date on the work order.",
  "Morning brief": "Set under the morning brief settings.",
  "Cleaning list": "Set under Cleaning › Settings.",
  "Week ahead": "Set under Cleaning › Settings.",
  "Review notice": "Set under Cleaning › Settings.",
};

const manual = (message: Scheduled) => !automaticVendorSends && message.kind === "Vendor reminder";
const time = (message: Scheduled) => manual(message) ? "Manual send" : hourLabel(message.hour);

export default async function ScheduledMessagesPage() {
  const { org } = await requireAdmin();
  const list = await scheduledMessages(org);
  const today = todayIn(org.timezone);
  const days = [...new Set(list.map((m) => m.day))];
  const held = list.filter((m) => m.hold).length;
  const stuck = list.filter((m) => m.problem).length;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Inbox</h1>
          <p className="text-sm text-slate-600">
            {automaticVendorSends
              ? "What Steward is set to send on its own, soonest first."
              : "Vendor reminders are manual. Review each reminder and choose Send now to deliver it."}
          </p>
        </div>
        <Link href="/messages/customize" className={secondaryButtonClass}>Customize messages</Link>
      </div>
      <Segmented className="mb-4 w-fit" label="Messages" items={[{ href: "/messages", label: "Inbox", current: false }, { href: "/messages/scheduled", label: "Scheduled", current: true, count: list.length }]} />

      <ScheduleFeedback key={org.id}>
        {list.length === 0 ? (
          <Empty title="Nothing is scheduled">
            {eventsEnabled
              ? "Messages appear here for vendor reminders, the morning brief and scheduled cleaning lists."
              : "Messages appear here for vendor reminders and the morning brief."}
          </Empty>
        ) : (
          <div data-scheduled>
            {(held > 0 || stuck > 0) && (
              <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950" data-scheduled-warn>
                {[held ? `${held} waiting for approval` : null, stuck ? `${stuck} that can't be sent as things stand` : null].filter(Boolean).join(" · ")}
              </p>
            )}
            <div className="space-y-5">
              {days.map((day) => (
                <section key={day} data-scheduled-day={day}>
                  <h2 className="mb-2 text-sm font-semibold text-slate-900">{day === today ? `Today · ${dayLabel(day)}` : day === addDays(today, 1) ? `Tomorrow · ${dayLabel(day)}` : dayLabel(day, true)}</h2>
                  <Card className="divide-y divide-slate-100 overflow-hidden">
                    {list.filter((m) => m.day === day).map((m) => (
                      <div key={m.key} data-scheduled-item={m.kind} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[6.5rem_minmax(0,1fr)_auto]">
                        <p className="text-sm font-semibold tabular-nums text-slate-900">
                          {time(m)}
                          {!manual(m) && m.day === today && <span className="block text-xs font-normal text-slate-500">or the next check</span>}
                        </p>
                        <div className="min-w-0 wrap-anywhere">
                          <p className="text-sm text-slate-900">
                            <span className="font-semibold">To {m.to}</span>
                            <span className="text-slate-500"> · {m.via.length ? `by ${m.via.join(" and ").toLowerCase()}` : "no way to send"}</span>
                          </p>
                          <p className="text-sm text-slate-700">{m.what}</p>
                          {m.hold && <p className="mt-1 text-sm font-medium text-amber-800" data-hold>{m.hold}</p>}
                          {m.deliveryNote && <p className="mt-1 text-sm text-slate-600">{m.deliveryNote}</p>}
                          {m.problem && <p className="mt-1 text-sm font-medium text-red-700" data-problem>{m.problem}</p>}
                        </div>
                        <div className="flex items-start gap-3 sm:flex-col sm:items-end sm:gap-1">
                          <Tag>{m.kind}</Tag>
                          <Link href={m.href} className="text-sm font-medium text-brand hover:underline" title={KIND_HELP[m.kind]}>
                            {m.kind === "Vendor reminder" ? "Open the work order" : m.kind === "Morning brief" ? "Brief settings" : m.kind === "Cleaning list" ? "Open that day" : "Open that week"}
                          </Link>
                        </div>
                        {m.sms && m.via.includes("Text") && (
                          <ScheduledText key={"text-" + m.sms.id} sms={m.sms} date={dayLabel(day, true)}
                            time={time(m)} blocked={!!(m.hold || m.problem)} brief={m.kind === "Morning brief"} />
                        )}
                        {m.email && m.via.includes("Email") && (
                          <ScheduledEmail key={"email-" + m.email.id} email={m.email} date={dayLabel(day, true)}
                            time={time(m)} blocked={!!(m.hold || m.problem)} />
                        )}
                      </div>
                    ))}
                  </Card>
                </section>
              ))}
            </div>
            <p className="mt-5 text-xs text-slate-500">
              Times are {org.timezone.replace(/_/g, " ")}. Steward checks for automatic messages every ten minutes to an hour. Texts sent in reply to something that happens, such as a job being finished or a new request coming in, aren&apos;t scheduled ahead and aren&apos;t listed here.
            </p>
          </div>
        )}
      </ScheduleFeedback>
    </>
  );
}
