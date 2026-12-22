import Link from "next/link";
import type { ReactNode } from "react";
import { PRIORITY_LABEL, STATUS_LABEL, type Priority, type Status } from "@/lib/constants";

export const inputClass =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 sm:text-sm";

export const buttonClass =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-brand px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-60";

export const secondaryButtonClass =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-60";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-slate-200 bg-white shadow-[0_2px_5px_#0f453707] ${className}`}>{children}</div>;
}

export function PageHeader({
  title,
  subtitle,
  action,
  back,
  grouped,
}: {
  grouped?: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <div className={grouped ? "st-heading st-group-header" : "st-heading mb-5"}>
      {back && (
        <Link href={back.href} className="no-print mb-2 inline-block text-sm font-medium text-slate-500 hover:text-slate-800" aria-label={`Back to ${back.label}`}>
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-36">
          <h1 className="break-words text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        </div>
        {action && <div className="no-print flex max-w-full shrink-0 flex-wrap justify-end gap-2">{action}</div>}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  className = "",
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

const pill = "inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold";

const STATUS_STYLE: Record<Status, string> = {
  open: "bg-sky-100 text-sky-800",
  in_progress: "bg-amber-100 text-amber-800",
  on_hold: "bg-slate-200 text-slate-700",
  done: "bg-emerald-100 text-emerald-800",
  cancelled: "bg-slate-100 text-slate-500 line-through",
};

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`${pill} ${STATUS_STYLE[status]}`}>{STATUS_LABEL[status]}</span>;
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  if (priority === "normal" || priority === "low") return null;
  const style = priority === "urgent" ? "bg-red-100 text-red-800" : "bg-orange-100 text-orange-800";
  return <span className={`${pill} ${style}`}>{PRIORITY_LABEL[priority]}</span>;
}

export function Tag({ children }: { children: ReactNode }) {
  return <span className={`${pill} bg-slate-100 text-slate-600`}>{children}</span>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
      <p className="font-semibold text-slate-800">{title}</p>
      {children && <div className="mt-1 text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function Detail({ label, children }: { label: string; children: ReactNode }) {
  if (children == null || children === false || children === "") return null;
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{children}</dd>
    </div>
  );
}

export type Segment = { href: string; label: ReactNode; current: boolean; count?: number; alert?: boolean; data?: string };

/** The one look for "show me this slice" choices: a grey track with the current choice raised in white. */
export function Segmented({ items, label, name, className = "" }: { items: Segment[]; label: string; name?: string; className?: string }) {
  return (
    <div role="group" aria-label={label} data-segmented={name} className={`flex max-w-full gap-1 overflow-x-auto rounded-lg bg-slate-200/70 p-1 ${className}`}>
      {items.map((it) => (
        <Link
          key={it.href}
          href={it.href}
          data-filter={it.data}
          aria-current={it.current ? "true" : undefined}
          className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ${it.current ? "bg-white text-slate-900 shadow-sm" : it.alert ? "text-red-700 hover:text-red-900" : "text-slate-600 hover:text-slate-900"}`}
        >
          {it.label}
          {it.count !== undefined && <span className={it.current ? "text-slate-500" : "opacity-80"}> · {it.count}</span>}
        </Link>
      ))}
    </div>
  );
}
