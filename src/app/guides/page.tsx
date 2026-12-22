import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { inventoryScope } from "@/lib/inventory";
import { verifiedInventory } from "@/lib/inventory-data";
import { aiConfigured } from "@/lib/nameplate";
import { guideTargets, listGuides, unassignedEquipment } from "@/lib/guide-data";
import { guideHref, guideMatches, recordHref } from "@/lib/guides";
import { GuideLibrary, TargetPicker } from "./library";
import { Teach } from "./teach";
import { Reader } from "./reader";
import { Header } from "./parts";
import "./guides.css";

export const metadata = { title: "Facilities guides", robots: { index: false, follow: false } };

type Query = {location?: string; asset?: string; guide?: string; teach?: string; review?: string};
export default async function GuidesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const session = await requireSession();
  const db = await getDb();
  const scope = await verifiedInventory(db, inventoryScope(session));
  if (!scope) notFound();
  const params = await searchParams;
  const targets = await guideTargets(db, scope);
  const selected = targets.find(t => t.id === params[t.type]);
  const single = params.guide !== undefined;
  const teaching = params.teach === "1";
  const reviewing = params.review === "1";
  const eligible = !single && selected ? targets.filter(t => guideMatches(t, selected)) : targets;
  const guides = teaching && !single ? [] : await listGuides(db, scope, eligible, params.guide);
  const opened = single ? guides[0] : undefined;
  const target = opened?.target ?? selected;
  const home = target ? guideHref(target) : "/guides";
  const back = teaching && opened ? "/guides?guide=" + opened.id : opened?.state === "pending"
    ? "/guides?review=1" : teaching || single || reviewing ? home : target ? recordHref(target) : "/dashboard";
  const key = [scope.orgId, scope.userId, params.guide, target?.id, teaching, reviewing].join("-");
  const missing = (single && !opened) || ((params.asset !== undefined || params.location !== undefined) && !selected);
  const previous = opened?.state === "pending" && opened.replaces
    ? (await listGuides(db, scope, targets, opened.replaces))[0] : undefined;
  return <div className="sg" key={key}>
    <Header back={back} />
    <main className="sg-shell">
      {missing ? <div className="sg-stack">
        <h1>Guide unavailable</h1>
        <p>It may have been removed or moved outside your access.</p>
        <Link className="sg-primary" href="/guides">All guides</Link>
      </div> : teaching && !target ? <TargetPicker targets={targets} unassigned={await unassignedEquipment(db, scope)} /> :
        teaching && target && opened?.state !== "pending" ?
        <Teach target={target} original={opened} ai={process.env.STEWARD_TEACH_ENABLED === "true" && aiConfigured()}
          cacheKey={"guide-v1-" + key} reviewer={scope.reviewer} /> :
        opened ? <Reader guide={opened} previous={previous} reviewer={scope.reviewer} canReport={!session.hidden.includes("work-orders")} /> :
        <GuideLibrary org={session.org.name} selected={selected} guides={guides} reviewing={reviewing} reviewer={scope.reviewer} />}
    </main>
  </div>;
}
