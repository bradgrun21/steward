import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { operations } from "@/lib/owner-operations";
import { ownerScope } from "@/lib/owner-scope";
import { Queue } from "../../organization/operations/queue";
import { MessageTabs } from "../message-tabs";
import "../../organization/organization.css";
import "../../organization/operations/operations.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inbox approvals", robots: { index: false, follow: false } };

export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ order?: string | string[] }>;
}) {
  const session = await getSession();
  const db = await getDb();
  if (!(await ownerScope(session, db))) notFound();
  const [{ order }, data] = await Promise.all([searchParams, operations(db, session)]);
  // A link only selects a job already in the owner's queue. Never load an arbitrary ID.
  const selected = data.jobs.find((job) => job.id === order)?.id;
  return (
    <div className="mx-auto max-w-[57rem]">
      <MessageTabs current="Approvals" />
      {order && !selected && (
        <p role="status" className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          That work order is no longer available for review. Showing all active orders.
        </p>
      )}
      <Queue key={selected ?? "all"} data={data} initialOrderId={selected} inbox />
    </div>
  );
}
