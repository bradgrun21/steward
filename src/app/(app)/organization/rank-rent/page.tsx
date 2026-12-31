import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { ownerScope } from "@/lib/owner-scope";
import { rentReport } from "@/lib/rent-store";
import { paramsOf, selectRows } from "@/lib/rent-view";
import { Finder } from "./finder";
import "../organization.css";
import "./rent.css";

export const dynamic = "force-dynamic";
export const metadata = {title: "Rank & Rent · Grun Leads", robots:{index:false,follow:false}};

export default async function RentPage({ searchParams }: { searchParams: Promise<Record<string,string|string[]|undefined>> }) {
  const session = await getSession();
  const db = await getDb();
  const scope = await ownerScope(session,db);
  if (!scope) notFound();
  const f = paramsOf(await searchParams);
  const {rows,employers,day,today,invalid} = await rentReport(db,scope);
  const filtered = selectRows(rows,f);
  const size = 20;
  const page = Math.max(1,Math.min(Math.ceil(filtered.length / size), Math.floor(Number(f.page)) || 1));
  const offset = (page-1) * size;
  const visible = filtered.slice(offset,offset+size);
  const sources = Object.fromEntries(Object.entries(employers).map(([county,source]) =>
    [county,{url:source.url,period:source.period}]));
  return <Finder filters={f} page={page} offset={offset} rows={visible} count={filtered.length}
    sources={sources} today={today} day={day} invalid={invalid}
    totals={{all:rows.length, both:rows.filter(r=>r.evidence===3).length,
      volume:rows.filter(r=>r.demand).length, web:rows.filter(r=>r.fresh).length,
      saved:rows.filter(r=>r.review?.stage==="Shortlist").length}}/>;
}
