import Link from "next/link";
import "./inbox.css";
import type { ReactNode } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { ThreadList } from "@/components/thread-list";
import { secondaryButtonClass } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { prettyPhone, threadList } from "@/lib/inbox";
import { smsConfigured } from "@/lib/sms";
import { MessageTabs } from "../message-tabs";

/** Conversations on the left, the open one beside them. On a phone, one at a time. */
export default async function InboxLayout({ children }: { children: ReactNode }) {
  const { org } = await requireAdmin();
  const threads = await threadList(org.id);
  const number = process.env.TWILIO_PHONE_NUMBER?.replace(/\D/g, "");
  return (
    <>
      <AutoRefresh seconds={15} />
      <div className="inbox-title mb-2 flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold lg:text-2xl tracking-tight text-slate-900">Inbox</h1>
          <p className="text-sm text-slate-600">
            {number ? <><span className="hidden sm:inline">Texts to and from </span>{prettyPhone(number)}</> : "Text messages"}
          </p>
        </div>
        <Link href="/messages/customize" data-customize aria-label="Customize messages" className={secondaryButtonClass}>
          Customize<span className="hidden sm:inline">&nbsp;messages</span>
        </Link>
      </div>
      <MessageTabs current="Inbox" />
      {!smsConfigured() && (
        <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Texting isn&apos;t switched on yet. Nothing can be sent or received until the Twilio settings are added.
        </p>
      )}
      <div className="st-inbox grid-cols-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:grid-cols-[19rem_minmax(0,1fr)]">
        <ThreadList threads={threads} timezone={org.timezone} />
        {children}
      </div>
    </>
  );
}
