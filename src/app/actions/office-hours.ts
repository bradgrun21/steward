"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { todayIn } from "@/lib/dates";
import { rateLimited, type ActionState } from "@/lib/form";
import { editHours } from "@/lib/office-hours";
import { reviewVisit } from "@/lib/office-review";
import { officeSites, readSchedule, writeSchedule } from "@/lib/office-store";

function refresh() {
  revalidatePath("/vendors/hours");
  revalidatePath("/dashboard");
}

export async function saveHours(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireAdmin();
  const [current, sites] = await Promise.all([readSchedule(org.id), officeSites(org.id)]);
  const stale = { error: "Office hours changed. Refresh this page before saving." };
  if (current.revision !== fd.get("revision")) return stale;
  const edited = editHours(current.settings, fd, sites.map(s => s.id), todayIn(org.timezone));
  if ("error" in edited) return edited;
  if (!await writeSchedule(org.id, current.revision, edited.value)) return stale;
  refresh();
  redirect("/vendors/hours?checked=1#visits");
}

export async function handleVisit(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user } = await requireAdmin();
  if (fd.get("action") === "email" && await rateLimited(`hours-mail:${org.id}:${user.id}`, 30, 3600000))
    return { error: "Too many sends this hour. Please try again later." };
  const result = await reviewVisit(org, user.id, todayIn(org.timezone), fd);
  refresh();
  return result;
}
