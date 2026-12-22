import Link from "next/link";
import type { ReactNode } from "react";
import { CampusArt } from "@/components/campus-art";
import { Icon } from "@/components/icon";
import { Field, inputClass } from "@/components/ui";

type Summary = { id: string; name: string; date: string; count: number; pending: number; finished: boolean };

export function WalkFields({ sites }: { sites: { id: string; name: string }[] }) {
  return <>
    <Field label="Building">
      <select name="siteId" defaultValue={sites.length === 1 ? sites[0].id : ""} className={inputClass}>
        <option value="">All buildings</option>
        {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </Field>
    <Field label="Name (optional)">
      <input name="name" maxLength={120} placeholder="Building and today’s date" className={inputClass} />
    </Field>
  </>;
}

export function WalkOverview({ rows, children }: { rows: Summary[]; children: ReactNode }) {
  return <div className="st-day">
    <header className="st-day-hero">
      <div className="hidden lg:block"><CampusArt /></div>
      <h1>Walkthroughs</h1>
      <p className="mt-2 text-slate-600 max-w-md">Capture issues by room, then review and assign the work.</p>
    </header>
    <div className="grid items-start gap-5 lg:grid-cols-3">
      <section className="st-panel">
        <div className="st-panel-head"><h2>Start a walkthrough</h2><Icon name="camera" className="size-5 text-brand" /></div>
        {children}
      </section>
      <section className="st-panel st-attention lg:col-span-2">
        <div className="st-panel-head"><h2>Recent walkthroughs <span>{rows.length}</span></h2></div>
        {!rows.length && <p className="p-5 text-sm text-slate-600">Your first walkthrough will appear here. You can return to it between rooms.</p>}
        {rows.map(({ id, name, date, count, pending, finished }) =>
          <Link key={id} href={"/walkthroughs/" + id} className="st-next" data-kind={pending ? "stuck" : undefined}>
            <span><Icon name={pending ? "list" : finished ? "check" : "camera"} /></span>
            <div>
              <h3>{name}</h3>
              <p>{date} · {count} {count === 1 ? "issue" : "issues"}</p>
              <p>{pending ? <strong className="font-semibold text-amber-800">{pending} to review</strong>
                : finished ? "Finished" : "In progress"}</p>
            </div>
            <Icon name="down" className="size-4 -rotate-90" />
          </Link>
        )}
      </section>
    </div>
  </div>;
}
