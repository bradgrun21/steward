"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireSession } from "@/lib/auth";
import { assign } from "@/lib/director";
import type { ActionState } from "@/lib/form";

export async function changeOwner(_: ActionState, fd: FormData): Promise<ActionState> {
  const session = await requireSession();
  const change = z
    .object({
      id: z.uuid(),
      kind: z.enum(["event", "order"]),
      previous: z.uuid().nullable(),
      owner: z.uuid(),
      shared: z.boolean(),
    })
    .safeParse({
      id: fd.get("id"),
      kind: fd.get("kind"),
      previous: fd.get("previous") || null,
      owner: fd.get("owner"),
      shared: fd.get("shared") === "yes",
    });
  if (!change.success) return { error: "Choose a team member." };
  const result = await assign(await getDb(), session, change.data);
  if (result.ok) revalidatePath("/", "layout");
  return result;
}
