"use client";
import { useState, useTransition } from "react";
import { checkRepairDraft } from "@/app/actions/invoice-upload";
import { RepairCheck } from "./repair-check";

export function DraftCheck({ items, job, total }: { items: string; job: string; total: string }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof checkRepairDraft>>>();
  const [busy, start] = useTransition();
  return (
    <div className="mt-3 space-y-2 text-sm">
      <button
        type="button"
        disabled={busy}
        className="font-semibold text-brand"
        onClick={() =>
          start(async () => {
            try {
              setResult(await checkRepairDraft(items, job, total));
            } catch {
              setResult({ error: "Unable to compare. Check the unit and try again." });
            }
          })
        }
      >
        {busy ? "Checking…" : result ? "Refresh comparison" : "Compare repair vs. replacement"}
      </button>
      {result?.error && <p role="alert">{result.error}</p>}
      {result?.units?.map((u) => (
        <RepairCheck key={JSON.stringify(u)} unit={u} linked />
      ))}
    </div>
  );
}
