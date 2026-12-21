import Link from "next/link";
import { Icon } from "./icon";
import { ActionMenu } from "./action-menu";
import { PageHeader, buttonClass } from "./ui";
import type { WorkView } from "@/lib/work-order-list";

export const VIEWS: Record<WorkView, string> = {
  active: "Active",
  mine: "Assigned to me",
  overdue: "Overdue",
  priority: "High or urgent",
  approval: "Needs approval",
  unassigned: "Unassigned",
  review: "Ready for review",
  visit: "Waiting on a visit",
  done: "Closed",
  all: "All work orders",
};

export function WorkHeader({ board, listUrl }: { board: boolean; listUrl: string }) {
  return (
    <PageHeader
      title="Work orders"
      action={
        <>
          <div className="st-switch" role="group" aria-label="View">
            <Link href={listUrl} aria-current={!board ? "page" : undefined}>
              <Icon name="list" className="size-4" />
              List
            </Link>
            <Link
              href={listUrl + (listUrl.includes("?") ? "&" : "?") + "board=1"}
              aria-current={board ? "page" : undefined}
            >
              <Icon name="board" className="size-4" />
              Board
            </Link>
          </div>
          <Link href="/work-orders/new" className={buttonClass + " st-new"}>
            <Icon name="plus" />
            New work order
          </Link>
        </>
      }
    />
  );
}

export function WorkFilters({
  view,
  q,
  bulkUrl,
  picking,
}: {
  view: WorkView;
  q: string;
  bulkUrl?: string;
  picking: boolean;
}) {
  return (
    <div className="st-work-filters no-print">
      <form key={q} className="st-search" role="search">
        <input type="hidden" name="view" value={view} />
        <Icon name="search" />
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search title or #number"
          maxLength={100}
          aria-label="Search work orders"
        />
        <button type="submit">Search</button>
      </form>
      <ActionMenu
        label={
          <>
            <span className="sr-only">Show </span>
            {VIEWS[view]}
          </>
        }
      >
        {Object.entries(VIEWS).map(([key, label]) => (
          <Link
            key={key}
            href={`/work-orders?view=${key}${q ? "&q=" + encodeURIComponent(q) : ""}`}
            aria-current={key === view ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </ActionMenu>
      {(q || view !== "active") && (
        <Link className="st-link" href="/work-orders">
          Reset
        </Link>
      )}
      {bulkUrl && (
        <Link data-pick-toggle className="st-link" href={bulkUrl}>
          {picking ? "Back to list" : "Add to visit"}
        </Link>
      )}
    </div>
  );
}
