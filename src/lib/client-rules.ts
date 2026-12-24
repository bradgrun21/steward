import type { WorkOrder } from "@/db/schema";
import { formatSchedule } from "./dates";
import { shiftMonth, type ReportJob } from "./report-math";

// How work is described to a client. Kept free of the database so it can be checked on its own.

type Facts = Pick<WorkOrder, "status" | "approvalStatus" | "vendorStatus" | "scheduledFor" | "pmTaskId">;
export type Tone = "wait" | "go" | "done" | "off";

/** One plain line on where a job stands, without the words the facilities team uses among themselves. */
export function whereItStands(wo: Facts): { label: string; tone: Tone } {
  if (wo.approvalStatus === "rejected") return { label: "Not approved", tone: "off" };
  if (wo.status === "cancelled") return { label: "Cancelled", tone: "off" };
  if (wo.status === "done") return { label: "Finished", tone: "done" };
  if (wo.approvalStatus === "pending") return { label: "Waiting for approval", tone: "wait" };
  if (wo.status === "on_hold") return { label: "On hold", tone: "wait" };
  if (wo.vendorStatus === "completed") return { label: "Work done, being checked", tone: "go" };
  if (wo.scheduledFor) return { label: `Scheduled for ${formatSchedule(wo.scheduledFor)}`, tone: "go" };
  if (wo.status === "in_progress" || wo.vendorStatus === "accepted") return { label: "In progress", tone: "go" };
  if (wo.vendorStatus === "sent") return { label: "Sent to the vendor", tone: "go" };
  // regular upkeep opens itself; nobody sent it in
  return { label: wo.pmTaskId ? "Planned" : "Received", tone: "go" };
}

/** What was billed in each of the last `count` months, oldest first. */
export function spendByMonth(jobs: Pick<ReportJob, "status" | "billed" | "billedOn">[], month: string, count = 6): { month: string; amount: number }[] {
  return Array.from({ length: count }, (_, i) => shiftMonth(month, i - count + 1)).map((m) => ({
    month: m,
    amount: jobs.filter((j) => j.status !== "cancelled" && j.billed !== null && j.billedOn?.startsWith(m)).reduce((s, j) => s + j.billed!, 0),
  }));
}
