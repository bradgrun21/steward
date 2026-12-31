import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { ownerScope } from "@/lib/owner-scope";
import { ownerBook, portfolio } from "@/lib/owner-store";
import { blank } from "@/lib/owner-model";
import { OrganizationDesk } from "./desk";
import "./organization.css";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function OrganizationPage({ searchParams }: { searchParams: Promise<{ view?: string; lead?: string }> }) {
  const session = await getSession();
  if (!(await ownerScope(session))) notFound();
  const db = await getDb();
  const { leads, removed, profiles, problem, discovery } = await ownerBook(db, session);
  const accounts = (await portfolio(db, session)).map((org) => ({
    ...org,
    ...(profiles.get(org.id) ?? { details: blank, revision: 0 }),
  }));
  const { view, lead } = await searchParams;
  return (
    <OrganizationDesk
      leadTitle={"Grun Leads"}
      leads={leads}
      removed={removed.map(({ id, revision, name, cities, service }) => ({ id, revision, name, cities, service }))}
      accounts={accounts}
      problem={problem}
      discovery={discovery}
      today={todayIn("America/Chicago")}
      initialView={view === "clients" ? "clients" : "leads"}
      startImport={view === "import"}
      startLead={typeof lead === "string" ? lead : undefined}
      startCalls={view === "calls"}
      startPicks={view === "picks"}
      startWebsites={view === "websites"}
    />
  );
}
