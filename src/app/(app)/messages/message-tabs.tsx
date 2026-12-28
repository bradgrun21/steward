import Link from "next/link";
import { getDb } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { replyCount } from "@/lib/contractor-replies";
import { ownerScope } from "@/lib/owner-scope";
import { scheduledMessages } from "@/lib/scheduled";

type Tab = "Inbox" | "Approvals" | "Scheduled";

/** Counts from the owner's private queue must never appear while acting as a client. */
export async function MessageTabs({ current, scheduled }: { current: Tab; scheduled?: number }) {
  const session = await requireAdmin();
  const db = await getDb();
  const owner = await ownerScope(session, db);
  const [pending, planned] = await Promise.all([
    owner ? replyCount(db, session) : 0,
    scheduled ?? scheduledMessages(session.org, false).then((items) => items.length),
  ]);

  function tab(label: Tab, href: string, count?: number) {
    const active = current === label;
    return (
      <Link
        href={href}
        prefetch={false}
        aria-current={active ? "page" : undefined}
        className={`flex min-h-10 grow items-center justify-center gap-1 rounded-md px-1.5 text-[13px] font-medium sm:px-3 sm:text-sm ${
          active ? "bg-white text-slate-900 shadow-sm" : "text-slate-700 hover:bg-white/60"
        }`}
      >
        {label}
        {count !== undefined && (
          <span
            className={
              label === "Approvals"
                ? "rounded-full bg-brand px-1.5 text-xs text-white"
                : "text-xs text-slate-600"
            }
          >
            {count}
            {label === "Approvals" && <span className="sr-only"> replies to review across all clients</span>}
          </span>
        )}
      </Link>
    );
  }
  return (
    <nav
      aria-label="Messages"
      className="mb-3 flex w-full max-w-full flex-wrap gap-0.5 rounded-lg bg-slate-200/70 p-1 sm:w-fit"
    >
      {tab("Inbox", "/messages")}
      {owner && tab("Approvals", "/messages/approvals", pending || undefined)}
      {tab("Scheduled", "/messages/scheduled", planned)}
    </nav>
  );
}
