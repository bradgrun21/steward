import { and, count, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { getDb, schema } from "@/db";
import { closeClient } from "@/app/actions/access";
import { logout } from "@/app/actions/auth";
import { BottomNav, SideNav } from "@/components/nav";
import { requireSession } from "@/lib/auth";
import { APP_NAME } from "@/lib/constants";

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
  return (
    <div className="min-h-screen lg:flex">
      <aside className="no-print hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white px-3 py-5 lg:flex">
        <Link href="/dashboard" className="mb-1 flex items-center gap-2 px-2">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand font-bold text-white">S</span>
          <span className="text-lg font-bold tracking-tight">{APP_NAME}</span>
        </Link>
        <p className="mb-5 truncate px-2 text-xs text-slate-500">{org.name}</p>
        <SideNav hidden={hidden} siteAdmin={siteAdmin} admin={admin} unread={unread} />
        <div className="mt-auto border-t border-slate-200 px-2 pt-4">
          <p className="truncate text-sm font-medium text-slate-800">{user.name}</p>
          <form action={logout}>
            <button className="mt-1 text-sm text-slate-500 hover:text-slate-900 hover:underline">Sign out</button>
          </form>
        </div>
      </aside>
      <header className="no-print flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
        <Link href="/dashboard" className="flex min-w-0 items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-brand text-sm font-bold text-white">S</span>
          <span className="truncate text-sm font-semibold">{org.name}</span>
        </Link>
        <form action={logout}>
          <button className="text-sm text-slate-500">Sign out</button>
        </form>
      </header>
      <div className="min-w-0 flex-1">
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
        <main className="mx-auto w-full min-w-0 max-w-5xl px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pb-12 lg:pt-8">{children}</main>
      </div>
      <BottomNav hidden={hidden} />
    </div>
  );
}
