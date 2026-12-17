"use client";

import { useActionState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/lib/form";
import { CopyButton } from "./copy-button";
import { buttonClass, secondaryButtonClass } from "./ui";

type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

export function ActionForm({
  action,
  children,
  className = "",
}: {
  action: Action;
  children: ReactNode;
  className?: string;
}) {
  const [state, formAction] = useActionState(action, undefined);
  return (
    <form action={formAction} className={className}>
      {children}
      {state?.error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {state.error}
        </p>
      )}
      {state?.ok && (
        <p role="status" className="mt-3 text-sm font-medium text-emerald-700">
          {state.ok}
        </p>
      )}
      {state?.link && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-2">
          <code data-link className="min-w-0 flex-1 break-all text-xs text-slate-700">{state.link}</code>
          <CopyButton text={state.link} />
        </div>
      )}
    </form>
  );
}

export function Submit({
  children,
  variant = "primary",
  className = "",
  confirm,
  name,
  value,
}: {
  /** sent with the form when this button is the one pressed */
  name?: string;
  value?: string;
  children: ReactNode;
  variant?: "primary" | "secondary" | "link-danger";
  className?: string;
  confirm?: string;
}) {
  const { pending } = useFormStatus();
  const base =
    variant === "primary"
      ? buttonClass
      : variant === "secondary"
        ? secondaryButtonClass
        : "text-sm font-medium text-red-700 hover:underline disabled:opacity-60";
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending}
      className={`${base} ${className}`}
      onClick={
        confirm
          ? (e) => {
              if (!window.confirm(confirm)) e.preventDefault();
            }
          : undefined
      }
    >
      {pending ? "Saving…" : children}
    </button>
  );
}
