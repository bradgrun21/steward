import { notFound } from "next/navigation";
import { Card, PageHeader, buttonClass, inputClass } from "@/components/ui";
import { getDb } from "@/db";
import { pilotScope } from "@/lib/assist-pilot";
import { pilotEquipment } from "@/lib/assist-equipment";
import { requireSession } from "@/lib/auth";

export const metadata = { title: "Equipment lookup" };

export default async function AssistPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const scope = pilotScope(await requireSession());
  if (!scope) notFound();
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.trim().slice(0, 100) : "";
  const equipment = await pilotEquipment(await getDb(), scope);
  const matches = equipment.filter((item) =>
    Object.values(item).join(" ").toLowerCase().includes(query.toLowerCase()));
  return (
    <>
      <PageHeader title="Equipment lookup" back={{ href: "/assets", label: "Equipment" }}
        subtitle={equipment[0]?.building ?? "Equipment lookup"} />
      <form key={query} className="mb-4 flex gap-2" role="search">
        <input name="q" maxLength={100} defaultValue={query} aria-label="Find equipment"
          placeholder="Room, name, model or label" className={inputClass + " min-w-0"} />
        <button className={buttonClass}>Find</button>
      </form>
      <p className="mb-3 text-sm text-slate-600">{matches.length} of {equipment.length} active items · Read only</p>
      {!matches.length && <Card className="p-4">{equipment.length ?
        "No match. Try the printed label code." : "No active equipment found. Ask your administrator to check the building assignment."}</Card>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {matches.map((item) => (
          <li key={item.code}>
            <Card className="p-4">
              <div className="flex justify-between gap-2">
                <h2 className="font-semibold">{item.name}</h2><code>{item.code}</code>
              </div>
              <p className="text-brand">{item.location}</p>
              <p className="text-sm text-slate-600">{item.manufacturer} {item.model || "Model not recorded"}</p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
