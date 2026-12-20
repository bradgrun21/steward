import { RepairCheck } from "./repair-check";
import { snapshot } from "@/lib/repair";
import Link from "next/link";
import type { Asset } from "@/db/schema";
import { reviewHealth } from "@/app/actions/unit-health";
import { categories, conditions, health } from "@/lib/unit-health";
import { unitRecords } from "@/lib/unit-records";
import { dollars } from "@/lib/money";
import { daysBetween } from "@/lib/dates";
import { ActionForm, Submit } from "./action-form";
import { inputClass } from "./ui";

export async function UnitHealth({
  asset,
  today,
  age,
  timezone,
  admin,
}: {
  asset: Asset;
  today: string;
  age: number | null;
  timezone: string;
  admin: boolean;
}) {
  const rows = await unitRecords(asset.orgId, asset.id, timezone);
  const review = asset.healthReview;
  const { score, range, rating, available, factors, classified, unknown, spending, lost } = health(
    rows,
    review,
    today,
    age,
    asset.expectedLifeYears,
    asset.replacementCost,
  );
  const parts = classified
    .filter((r) => r.component && r.installed)
    .sort((a, b) => b.installed!.localeCompare(a.installed!));
  const top = factors.filter((f) => f.loss && f.loss === factors[0].loss);
  const confidence = available === 100 ? "High" : available >= 60 ? "Medium" : "Low";
  const summary = "cursor-pointer py-3 font-semibold";
  return (
    <>
      <details id="unit-health" className="scroll-mt-24 rounded-2xl border border-emerald-200 bg-white px-4 text-sm">
        <summary className="cursor-pointer py-4 text-brand-dark">
          <span className="font-bold">Equipment health</span>
          <strong className="float-right">
            {score !== null ? score + "/100" : available ? range.join("–") + " / 100" : "Needs data"}
          </strong>
          <span className="mt-2 block h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            <span className="flex h-full">
              <span
                className={
                  score === null ? "bg-slate-400" : score < 60 ? "bg-red-600" : score < 75 ? "bg-amber-500" : "bg-brand"
                }
                style={{ width: range[0] + "%" }}
              />
              <span className="bg-slate-200" style={{ width: 100 - available + "%" }} />
            </span>
          </span>
          <span className="mt-2 block text-xs">
            {rating} · {confidence} confidence · Why this score?
          </span>
        </summary>
        <div className="divide-y divide-slate-100 pb-3">
          <div className="pb-3 space-y-2">
            {lost > 0 && (
              <p>
                <strong>
                  {top.length > 1 ? "Largest factors" : "Largest factor"} · {top.map((f) => f.name).join(", ")}
                </strong>
                <br />
                {top[0].loss} of {lost} points lost{top.length > 1 ? " each" : ""} (
                {Math.round((100 * top[0].loss!) / lost)}%).
              </p>
            )}
            <p>
              {available} of 100 points assessed.{" "}
              {available < 100 ? "The range covers all possible values for missing factors. " : ""}Confidence reflects
              record coverage. This is a planning guide. Age alone does not warrant replacement.
            </p>
            {review.condition === "critical" && (
              <p className="font-bold text-red-800">Critical condition recorded. Arrange an inspection.</p>
            )}
            {unknown.length > 0 && (
              <a className="font-semibold text-brand" href="#health-review">
                {unknown.length} records need review ↓
              </a>
            )}
          </div>
          {factors.map((f) => (
            <details key={f.name}>
              <summary className={summary}>
                {f.name}
                <span className="float-right">{f.loss === null ? "Unknown" : f.loss ? "−" + f.loss : "0 lost"}</span>
              </summary>
              <p className="pb-2">
                {f.detail} Maximum loss {f.max}.
              </p>
              {f.records.map((r) => (
                <Link
                  className="block border-t py-2 text-brand break-words"
                  href={"/work-orders/" + r.order}
                  key={r.key}
                >
                  #{r.number} · {r.date} · {r.description}
                  {r.cents !== null && " · " + dollars(r.cents)} ·{" "}
                  {review.items?.[r.key] ? categories[review.items[r.key].category] : "Unreviewed"}
                  {f.name === "Scheduled maintenance" && " · Due " + r.due + " · " + (r.completed ?? "Incomplete")}
                </Link>
              ))}
              {f.name === "Physical condition" && admin && (
                <ActionForm action={reviewHealth.bind(null, asset.id, "condition")} className="pb-3 space-y-2">
                  <select
                    name="condition"
                    className={inputClass}
                    aria-label="Physical condition"
                    defaultValue={review.condition ?? ""}
                  >
                    <option value="">Unknown</option>
                    {Object.keys(conditions).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <Submit>Save today’s assessment</Submit>
                </ActionForm>
              )}
            </details>
          ))}
          <details>
            <summary className={summary}>Component history · {parts.length}</summary>
            <p>Replacement resets the part’s age. The unit keeps its installation date and failure history.</p>
            {parts.map((r) => (
              <Link className="block py-2 text-brand" key={r.key} href={"/work-orders/" + r.order}>
                {r.component} · {r.installed} · {(daysBetween(r.installed!, today) / 365.25).toFixed(1)} yrs · #
                {r.number}
              </Link>
            ))}
          </details>
          <details>
            <summary className={summary}>Lifetime spending</summary>
            {Object.entries(spending).map(([k, v]) => (
              <p key={k} className="flex justify-between py-1">
                <span>{k === "unknown" ? "Unreviewed" : categories[k as keyof typeof categories]}</span>
                {dollars(v)}
              </p>
            ))}
            <strong>Recorded total · {dollars(Object.values(spending).reduce((a, b) => a + b, 0))}</strong>
            <p className="py-2">
              Only corrective charges count against health. {rows.filter((r) => r.cents === null).length} records have
              no allocated amount.
            </p>
          </details>
          <details id="health-review" className="scroll-mt-24">
            <summary className={summary}>Review work · {unknown.length} pending</summary>
            <p>
              Working part replaced early? Choose Preventive. Record failed parts as repairs. A scheduled visit can
              include both.
            </p>
            {[...classified]
              .sort((a, b) => Number(!!a.category) - Number(!!b.category))
              .map((r) => (
                <details key={r.key} className="border-t border-slate-100">
                  <summary className={summary}>
                    #{r.number} · {r.description} · {r.category ? categories[r.category] : "Review"}
                  </summary>
                  <Link href={"/work-orders/" + r.order} className="text-brand">
                    {r.date} · {r.cents !== null ? dollars(r.cents) : "No amount"} · Open job ↗
                  </Link>
                  {admin && (
                    <ActionForm action={reviewHealth.bind(null, asset.id, r.key)} className="space-y-2 py-3">
                      <select
                        className={inputClass}
                        aria-label="Work type"
                        name="category"
                        defaultValue={r.category ?? ""}
                      >
                        <option value="">Unreviewed</option>
                        {Object.entries(categories).map(([k, v]) => (
                          <option value={k} key={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <label className="block">
                        Replaced part (optional)
                        <input className={inputClass} name="component" defaultValue={r.component} maxLength={80} />
                      </label>
                      <label className="block">
                        Part installed
                        <input
                          type="date"
                          className={inputClass}
                          name="installed"
                          defaultValue={r.installed}
                          max={today}
                        />
                      </label>
                      <Submit>Save</Submit>
                      {process.env.ANTHROPIC_API_KEY && (
                        <Submit
                          variant="secondary"
                          name="intent"
                          value="suggest"
                          confirm="Send this job title and line description for paid AI classification?"
                        >
                          Suggest with AI
                        </Submit>
                      )}
                    </ActionForm>
                  )}
                </details>
              ))}
          </details>
        </div>
      </details>
      <RepairCheck key={asset.id} unit={snapshot(asset, rows, today)} />
    </>
  );
}
