import Link from "next/link";
import { Card, Empty, PageHeader, secondaryButtonClass } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { buildBrief } from "@/lib/brief";
import { hourLabel } from "@/lib/brief-rules";
import { baseUrl } from "@/lib/base-url";
import { generateDueMaintenance } from "@/lib/work-orders";

export const metadata = { title: "Morning brief" };

// What the morning text links to: today's list in full, always current.
export default async function BriefPage() {
  const { org } = await requireAdmin();
  await generateDueMaintenance(org, await baseUrl());
  const sections = await buildBrief(org);
  const total = sections.reduce((n, s) => n + s.items.length, 0);
  const b = org.brief ?? {};
  const to = (b.phones?.length ?? 0) + (b.emails?.length ?? 0);
  return (
    <>
      <PageHeader
        title="Morning brief"
        subtitle={
          b.on && to
            ? `Sent at ${hourLabel(b.hour ?? 7)}${b.weekdays ? " on weekdays" : " every day"} to ${to} ${to === 1 ? "place" : "places"}. This page is always up to date.`
            : "Not being sent yet. Switch it on in Settings to get this by text and email each morning."
        }
        action={<Link href="/settings" className={secondaryButtonClass}>Who gets it</Link>}
      />
      {total === 0 ? (
        <Empty title="Nothing needs you today">No visits today, nothing waiting on you, nothing stuck and no recurring work due this week.</Empty>
      ) : (
        <div className="space-y-5" data-brief-page>
          {sections
            .filter((s) => s.items.length)
            .map((s) => (
              <section key={s.key} data-brief-section={s.key}>
                <h2 className="mb-2 font-semibold text-slate-900">
                  {s.title} <span className="font-normal text-slate-500">· {s.items.length}</span>
                </h2>
                <Card className="divide-y divide-slate-100 overflow-hidden">
                  {s.items.map((i, n) => (
                    <Link key={n} href={i.href} className="block px-4 py-3 text-sm text-slate-800 hover:bg-slate-50">
                      {i.text}
                    </Link>
                  ))}
                </Card>
              </section>
            ))}
        </div>
      )}
    </>
  );
}
