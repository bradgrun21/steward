import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { ownerScope } from "@/lib/owner-scope";
import { ownerBook } from "@/lib/owner-store";
import { facts } from "@/lib/owner-fit";
import { readMarkets, readCapacity } from "@/lib/rgv-store";
import { getEmployers } from "@/lib/rgv-employers";
import { industries, markets } from "@/lib/rgv-market";
import { MarketDesk } from "./market-desk";
import "../organization.css";
import "./markets.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Market intelligence · Grun Leads", robots: { index: false, follow: false } };

export default async function MarketsPage({ searchParams }: { searchParams: Promise<{ city?: string }> }) {
  const session = await getSession();
  const db = await getDb();
  if (!(await ownerScope(session, db))) notFound();
  const [data, counties, book, params, capacity] = await Promise.all([
    readMarkets(db, session), getEmployers(), ownerBook(db, session), searchParams, readCapacity(db, session),
  ]);
  const employers = Object.fromEntries(Object.entries(counties).map(([name, area]) => [name, {
    ...area, counts: Object.fromEntries(Object.entries(area.counts).filter(([code]) => Object.hasOwn(industries, code))),
  }]));
  const leads = book.leads.filter(l => !l.blocked && l.stage !== "Pass" && ["Trade", "Commercial trade"].includes(facts(l).trade))
    .map(l => ({ id: l.id, name: l.name, cities: l.cities, service: l.service, keyword: l.rank?.keyword,
      rankCity: l.rank?.city, maps: l.rank?.maps.position, checked: l.rank?.maps.checked }));
  return <MarketDesk data={data} capacity={capacity} employers={employers} leads={leads} today={todayIn("America/Chicago")}
    initialCity={params.city && markets.includes(params.city) ? params.city : "McAllen"} />;
}
