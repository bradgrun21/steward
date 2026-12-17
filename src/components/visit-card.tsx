import Link from "next/link";
import { addToVisit, takeBackFromVisit } from "@/app/actions/focus";
import { formatDate } from "@/lib/dates";
import { ActionForm, Submit } from "./action-form";
import { Card, inputClass } from "./ui";

export type VisitTask = { id: string; title: string; nextDueDate: string };

/** The choice list of recurring visits a request can ride along on. */
export function VisitSelect({ tasks }: { tasks: VisitTask[] }) {
  return (
    <select
      name="taskId"
      required
      defaultValue=""
      aria-label="Recurring visit"
      className={`${inputClass} sm:max-w-xs`}
    >
      <option value="" disabled>
        Choose a recurring visit
      </option>
      {tasks.map((t) => (
        <option key={t.id} value={t.id}>
          {t.title} (next {formatDate(t.nextDueDate)})
        </option>
      ))}
    </select>
  );
}

/** On a work order: put it on a recurring visit, or see the one it's waiting on. */
export function VisitCard({
  workOrderId,
  tasks,
  waiting,
}: {
  workOrderId: string;
  tasks: VisitTask[];
  waiting: { task: VisitTask; done: boolean } | null;
}) {
  if (waiting) {
    return (
      <div data-visit-waiting>
        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">
            {waiting.done
              ? "Done on a recurring visit"
              : "Waiting on a recurring visit"}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {waiting.done
              ? "This was checked off on "
              : "This is a focus item on "}
            <Link
              href={`/maintenance/${waiting.task.id}`}
              className="font-medium text-brand hover:underline"
            >
              {waiting.task.title}
            </Link>
            {waiting.done
              ? "."
              : `, next due ${formatDate(waiting.task.nextDueDate)}. It closes by itself when that item is checked off.`}
          </p>
          {!waiting.done && (
            <ActionForm
              action={takeBackFromVisit.bind(null, workOrderId)}
              className="mt-3"
            >
              <Submit
                variant="secondary"
                confirm="Take this off the visit and handle it on its own?"
              >
                Take it off the visit
              </Submit>
            </ActionForm>
          )}
        </Card>
      </div>
    );
  }
  if (!tasks.length) return null;
  // sits at the foot of the work order's focus items card, not in a card of its own
  return (
    <div data-visit-add className="mt-4 border-t border-slate-100 pt-3">
      <h3 className="text-sm font-semibold text-slate-900">
        Or put the whole request on a recurring visit
      </h3>
      <p className="mt-0.5 text-sm text-slate-500">
        Doesn&apos;t need its own trip? The vendor sees it with the photos on a
        visit that&apos;s already coming, and this closes when it&apos;s
        checked off.
      </p>
      <ActionForm
        action={addToVisit}
        className="mt-2 flex flex-wrap items-center gap-3"
      >
        <input type="hidden" name="wo" value={workOrderId} />
        <VisitSelect tasks={tasks} />
        <Submit variant="secondary">Add to this visit</Submit>
      </ActionForm>
    </div>
  );
}
