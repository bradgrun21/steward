import Link from "next/link";
import type { ReactNode } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { ThreadList } from "@/components/thread-list";
import { Segmented, secondaryButtonClass } from "@/components/ui";
import { scheduledMessages } from "@/lib/scheduled";
import { requireAdmin } from "@/lib/auth";
import { prettyPhone, threadList } from "@/lib/inbox";
import { smsConfigured } from "@/lib/sms";

/** Conversations on the left, the open one beside them. On a phone, one at a time. */
export default async function InboxLayout({ children }: { children: ReactNode }) {
  const { org } = await requireAdmin();
  const threads = await threadList(org.id);
  const scheduled = (await scheduledMessages(org, false)).length;
  const number = process.env.TWILIO_PHONE_NUMBER?.replace(/\D/g, "");
  return (
    <>
      <AutoRefresh seconds={15} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Inbox</h1>
          <p className="text-sm text-slate-600">{number ? `Texts to and from ${prettyPhone(number)}` : "Text messages"}</p>
        </div>
        <Link href="/messages/customize" data-customize className={secondaryButtonClass}>
          Customize messages
        </Link>
      </div>
      <Segmented className="mb-3 w-fit" label="Messages" items={[{ href: "/messages", label: "Inbox", current: true }, { href: "/messages/scheduled", label: "Scheduled", current: false, count: scheduled }]} />
      {!smsConfigured() && (
        <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Texting isn&apos;t switched on yet. Nothing can be sent or received until the Twilio settings are added.
        </p>
      )}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:grid lg:h-[calc(100dvh-18.5rem)] lg:min-h-[28rem] lg:grid-cols-[19rem_minmax(0,1fr)]">
        <ThreadList threads={threads} timezone={org.timezone} />
        {children}
      </div>
    </>
  );
}
