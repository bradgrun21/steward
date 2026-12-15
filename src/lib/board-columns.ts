import type { WorkOrder } from "@/db/schema";
import type { Priority } from "./constants";

// Plain definitions shared by the server and the board on screen.

// The board sorts every open job into one of these columns from what is
// already recorded about it. Nothing extra is stored.
export const COLUMNS = [
  { key: "approval", label: "Needs approval", short: "Approval" },
  { key: "assign", label: "To assign", short: "To assign" },
  { key: "scheduled", label: "Scheduled", short: "Scheduled" },
  { key: "progress", label: "In progress", short: "In progress" },
  { key: "done", label: "Done, last 14 days", short: "Done" },
] as const;
export type ColumnKey = (typeof COLUMNS)[number]["key"];

export const DONE_DAYS = 14;

export const SOURCE_LABEL: Record<WorkOrder["source"], string> = {
  staff: "Staff",
  public: "Public report",
  pm: "Scheduled upkeep",
  monitor: "Thermostat alert",
  text: "Texted in",
};

type Placed = Pick<WorkOrder, "status" | "approvalStatus" | "vendorId" | "assignedToId">;

export function columnOf(wo: Placed): ColumnKey | null {
  if (wo.status === "done") return "done";
  if (wo.status === "cancelled") return null;
  if (wo.approvalStatus === "pending") return "approval";
  if (wo.status === "in_progress") return "progress";
  const someone = Boolean(wo.vendorId || wo.assignedToId);
  // a job on hold stays where the work stands: with someone, or still unassigned
  if (wo.status === "on_hold") return someone ? "progress" : "assign";
  return someone ? "scheduled" : "assign";
}

export type BoardCard = {
  id: string;
  number: number;
  title: string;
  column: ColumnKey;
  priority: Priority;
  onHold: boolean;
  category: string | null;
  source: WorkOrder["source"];
  buildingId: string | null;
  place: string | null;
  asset: string | null;
  vendorId: string | null;
  vendor: string | null;
  vendorStatus: WorkOrder["vendorStatus"];
  assignedToId: string | null;
  assignee: string | null;
  dueDate: string | null;
  scheduledFor: string | null;
  created: string; // YYYY-MM-DD
  completed: string | null;
  cents: number | null;
};

export type BoardData = {
  cards: BoardCard[];
  buildings: { id: string; name: string }[];
  vendors: { id: string; name: string }[];
  team: { id: string; name: string }[];
  categories: string[];
};
