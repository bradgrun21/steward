"use server";
import { eventsEnabled, eventsPausedMessage } from "@/lib/events-switch";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { distribute,SeriesError } from "@/lib/event-series";
import { snapshot } from "@/lib/event-plans";
import { str, type ActionState } from "@/lib/form";

export async function reviewMail(id: string, _: ActionState, fd: FormData): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org, user, home } = await requireAdmin();
  const db = await getDb(), orgId = org.id;
  const { eventMessages: m, eventPlans: p, calendarEvents: c } = schema;
  const text = str(fd, "text", 12000), event = str(fd, "event");
  const dismiss = str(fd, "op") === "dismiss";
  if (home || !z.uuid().safeParse(id).success) return { error: "Unavailable." };
  if (!dismiss && (!text || !z.uuid().safeParse(event).success)) return { error: "Choose an event and enter the details to share." };
  const target = await db.transaction(async tx => {
    const owned = and(eq(m.orgId, orgId), eq(m.id, id), eq(m.state, "review"));
    const [row] = await tx.select().from(m).where(owned).for("update");
    if (!row) return;
    if (dismiss) {
      await tx.update(m).set({ state: "dismissed", body: "", sender: "", subject: "" }).where(owned);
      return "dismissed";
    }
    const [e] = await tx.select().from(c).where(and(eq(c.id, event), eq(c.orgId, orgId))).for("share");
    if (!e) return;
    await tx.insert(p).values({ orgId, ...snapshot(e) }).onConflictDoNothing();
    const [plan] = await tx.select().from(p).where(and(eq(p.orgId, orgId), eq(p.key, e.key))).for("update");
    const label = row.kind === "reply" ? "Staff text" : "Email";
    const note = { id: randomUUID(), text: label + " · " + text, by: user.name, at: new Date().toISOString() };
    await distribute(tx,e,org.timezone,fd,{kind:"note",note});
    await tx.update(p).set({ details: { ...plan.details, notes: [note, ...plan.details.notes ?? []] } }).where(and(eq(p.id, plan.id), eq(p.orgId, orgId)));
    await tx.update(m).set({ state: "linked", planId: plan.id, body: "" }).where(owned);
    return plan.id;
  }).catch(error=>{if(error instanceof SeriesError)return undefined;throw error;});
  if (!target) return { error: "Event or message changed. Refresh the inbox." };
  revalidatePath("/events", "layout");
  if (target === "dismissed") return { ok: "Dismissed." };
  redirect("/events/" + target);
}
