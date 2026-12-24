import Link from "next/link";
import { clientApprove, clientReject } from "@/app/actions/client";
import { whereItStands, type Tone } from "@/lib/client-rules";
import type { ClientJob } from "@/lib/client-view";
import { ActionForm, Submit } from "./action-form";
import { Icon } from "./icon";
import { Field, inputClass } from "./ui";

export const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });

const TONE: Record<Tone, string> = {
  wait: "bg-amber-100 text-amber-900",
  go: "bg-sky-100 text-sky-900",
  done: "bg-emerald-100 text-emerald-900",
  off: "bg-slate-200 text-slate-700",
};

export function Standing({ job }: { job: ClientJob }) {
  const { label, tone } = whereItStands(job);
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[tone]}`}>{label}</span>;
}

export function JobRows({ jobs, day }: { jobs: ClientJob[]; day: (d: Date) => string }) {
  return (
    <ul className="divide-y divide-slate-100">
      {jobs.map((j) => (
        <li key={j.id}>
          <Link href={`/client/job/${j.id}`} data-job={j.number} className="flex items-center gap-3 px-5 py-3.5 hover:bg-slate-50">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-slate-900">
                {j.title}
                {j.priority === "urgent" && j.status !== "done" && <span className="ml-2 text-xs font-semibold text-red-700">Urgent</span>}
              </p>
              <p className="mt-0.5 text-sm text-slate-500">
                {[j.where, j.status === "done" && j.completedAt ? `Finished ${day(j.completedAt)}` : j.pmTaskId ? "Regular upkeep" : `Reported ${day(j.createdAt)}`, j.cost !== null ? money(j.cost) : null].filter(Boolean).join(" · ")}
              </p>
              {j.status !== "done" && (
                <p className="mt-1.5">
                  <Standing job={j} />
                </p>
              )}
            </div>
            <Icon name="down" className="size-4 -rotate-90 text-slate-400" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Approve with a limit, or turn it down. Only shown to clients who may decide. */
export function Decide({ job, limit, similar }: { job: ClientJob; limit: number | null; similar: { low: number; high: number } | null }) {
  return (
    <div className="mt-3">
      {similar && (
        <p className="mb-3 text-sm text-slate-600">
          Similar work here has cost <strong className="text-slate-900">{similar.low === similar.high ? money(similar.low) : `${money(similar.low)} to ${money(similar.high)}`}</strong>.
        </p>
      )}
      <ActionForm action={clientApprove.bind(null, job.id)}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Spend up to ($)" className="w-36">
            <input name="nte" inputMode="numeric" required defaultValue={limit ?? ""} className={inputClass} />
          </Field>
          <Submit>Approve</Submit>
        </div>
      </ActionForm>
      <details className="mt-3 text-sm">
        <summary className="inline-block py-1 font-medium text-slate-600 hover:text-slate-900">Don&apos;t approve</summary>
        <ActionForm action={clientReject.bind(null, job.id)} className="mt-2 space-y-3">
          <Field label="Why not? (optional)">
            <input name="reason" maxLength={500} className={inputClass} />
          </Field>
          <Submit variant="secondary">Turn it down</Submit>
        </ActionForm>
      </details>
    </div>
  );
}
