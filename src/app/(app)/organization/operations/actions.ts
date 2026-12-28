"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { getSession, createSession } from "@/lib/auth";
import { resolveContractor } from "@/lib/contractor-replies";
import { ownerScope } from "@/lib/owner-scope";
import { operate, type Operation } from "@/lib/owner-operations";
import { readOrders } from "@/lib/ops-data";

export async function updateOperation(id: string, revision: number, command: Operation) {
  const result = await operate(await getDb(), await getSession(), id, revision, command);
  if (command?.mode !== "refine") revalidatePath("/organization/operations");
  return result;
}

export async function openOrder(id: string) {
  const session = await getSession();
  const db = await getDb();
  if (!session || !(await ownerScope(session, db)) || !z.uuid().safeParse(id).success) notFound();
  const [job] = await readOrders(db, id);
  if (!job) notFound();
  if (job.orgId !== session.org.id) await createSession(session.user, job.orgId);
  redirect("/work-orders/" + job.id);
}

export async function resolveReply(id: string, action: "attach" | "dismiss" | "review", workOrderId?: string) {
  const result = await resolveContractor(await getDb(), await getSession(), id, action, workOrderId);
  revalidatePath("/organization/operations");
  return result;
}
