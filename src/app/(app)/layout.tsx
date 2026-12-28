import { Suspense } from "react";
import { WorkspaceBack } from "@/components/workspace-back";
import { AskSteward, StewardTools } from "@/components/ask-steward";
import { pilotScope } from "@/lib/assist-pilot";
import { inventoryScope } from "@/lib/inventory";
import { verifiedInventory } from "@/lib/inventory-data";
import "./workspace.css";
import "./nested-list.css";
import "./today.css";
import { and, count, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { closeClient } from "@/app/actions/access";
import { logout } from "@/app/actions/auth";
import { InboxLink, Logo, Navigation, UserMenu } from "@/components/nav";
import { getDb, schema } from "@/db";
import { ReplyAlert } from "./organization/operations/reply-alert";
import { ownerScope } from "@/lib/owner-scope";
import { requireSession } from "@/lib/auth";
import { Icon } from "@/components/icon";
import { aiConfigured } from "@/lib/nameplate";
import { navFor } from "@/lib/nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const { user, org, home, hidden, siteAdmin } = session;
  const equipment = pilotScope(session);
  const gate = inventoryScope(session);
  const inventory = gate && await verifiedInventory(await getDb(), gate);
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
  const tabs = navFor({ hidden, siteAdmin, inventory: !!inventory });
  const owner = await ownerScope(session);
  const links = [
    ...(owner ? [{ href: "/organization", label: "Organization dashboard" }] : []),
    ...(admin ? [{ href: "/reports/monthly", label: "Monthly report" }] : []),
    { href: "/settings", label: admin ? "Settings and team" : "Settings" },
    ...(siteAdmin ? [{ href: "/clients", label: "Clients" }] : []),
  ];
  return (
    <StewardTools key={org.id + user.id} access={{
      org: org.name, ai: admin && aiConfigured(), inventory: !!inventory, equipment: !!equipment,
      walkthroughs: !hidden.includes("walkthroughs"), work: !hidden.includes("work-orders"),
    }}>
      <div className="steward-shell min-h-screen">
        <a href="#workspace" className="st-skip no-print">
          Skip to content
        </a>
        <Navigation tabs={tabs} admin={admin} account={links} />
        <header className="no-print st-top">
          <Suspense fallback={null}>
            <WorkspaceBack scope={org.id + ":" + user.id} />
          </Suspense>
          <Logo />
          <div className="st-org">
            {org.coverPhoto ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/files/${org.coverPhoto}`} alt="" className="size-9 shrink-0 rounded-lg object-cover" />
            ) : (
              <Icon name="buildings" />
            )}
            {siteAdmin ? (
              <Link href="/clients" title="Manage clients" className="flex min-w-0 items-center gap-1 hover:text-brand">
                <span className="truncate">{org.name}</span>
                <Icon name="down" className="size-4" />
              </Link>
            ) : (
              <span className="truncate">{org.name}</span>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-3">
            <AskSteward />
            {admin && <InboxLink unread={unread} />}
            <UserMenu
              name={user.name}
              role={siteAdmin ? "Site administrator" : admin ? "Admin" : "Staff"}
              links={links}
              logout={logout}
            />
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
        {owner && <ReplyAlert />}
        <main id="workspace" className="st-main">
          {children}
        </main>
      </div>
    </StewardTools>
  );
}
