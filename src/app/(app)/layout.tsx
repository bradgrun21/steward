import { and, count, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { closeClient } from "@/app/actions/access";
import { logout } from "@/app/actions/auth";
import { BottomNav, InboxLink, SubNav, TopTabs, UserMenu } from "@/components/nav";
import { getDb, schema } from "@/db";
import { requireSession } from "@/lib/auth";
import { APP_NAME } from "@/lib/constants";
import { navFor } from "@/lib/nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, org, home, hidden, siteAdmin } = await requireSession();
  const admin = user.role === "admin";
  let unread = 0;
  if (admin) {
    const db = await getDb();
    const { smsMessages } = schema;
    [{ unread }] = await db
      .select({ unread: count() })
      .from(smsMessages)
      .where(and(eq(smsMessages.orgId, org.id), eq(smsMessages.direction, "in"), isNull(smsMessages.readAt)));
  }
  const tabs = navFor({ hidden, siteAdmin });
  const links = [
    ...(admin ? [{href:"/reports/monthly",label:"Monthly report"}] : []),
    { href: "/settings", label: admin ? "Settings and team" : "Settings" },
    ...(siteAdmin ? [{ href: "/clients", label: "Clients" }] : []),
  ];
  return (
    <div className="steward-shell min-h-screen">
      <header className="no-print sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-4 sm:px-6 lg:h-16 lg:px-8">
          <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5">
            <svg aria-hidden viewBox="0 0 34 26" className="w-8 shrink-0">
              <path fill="#14734f" d="M1 14 17 2v7L1 21z"/>
              <path fill="#47be92" d="M17 2 33 14v7L17 9z"/>
            </svg>
            <span className="text-xl font-bold tracking-tight text-brand-dark">{APP_NAME}</span>
            <span className="truncate border-l border-slate-200 pl-2 text-xs font-medium text-slate-600">
              {org.name}
            </span>
          </Link>
          <div className="ml-auto flex items-center gap-2.5">
            {admin && <InboxLink unread={unread} />}
            <UserMenu name={user.name} role={siteAdmin ? "Site administrator" : admin ? "Admin" : "Staff"} links={links} logout={logout} />
          </div>
        </div>
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
          <TopTabs tabs={tabs} />
        </div>
      </header>
      {home && (
        <form
          action={closeClient}
          className="no-print flex flex-wrap items-center justify-between gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-950 sm:px-6 lg:px-8"
        >
          <span>
            You have <strong>{org.name}</strong> open as site administrator. Changes you make are made in this client.
          </span>
          <button className="font-semibold underline">Back to {home.name}</button>
        </form>
      )}
      <SubNav tabs={tabs} />
      <main className="mx-auto w-full min-w-0 max-w-6xl px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pb-12 lg:pt-6">{children}</main>
      <BottomNav admin={admin} tabs={tabs} />
    </div>
  );
}
