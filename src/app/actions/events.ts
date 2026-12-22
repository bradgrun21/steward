"use server";

import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { requireTab } from "@/lib/auth";
import { isValidDate } from "@/lib/dates";
import { snapshot } from "@/lib/event-plans";
import { saveManual } from "@/lib/manual-events";
import { str, type ActionState } from "@/lib/form";
import { saveDocument, removeStored } from "@/lib/uploads";
import { insertWorkOrders } from "@/lib/work-orders";

const { eventPlans: p, calendarEvents: c, eventTasks: t, users, workOrders: w } = schema;
const valid = (s: string) => z.uuid().safeParse(s).success;
class Invalid extends Error { }
const stale = "This event changed. Refresh Events and try again.";

export async function updateEvent(id: string, key: string, op: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user, hidden } = await requireTab("calendar");
  const orgId = org.id;
  const db = await getDb();
  if (!valid(id) || typeof key !== "string") return { error: stale };
  const ref = str(fd, "ref");
  const title = str(fd, "title", 200);
  const due = str(fd, "due");
  const assignedToId = str(fd, "owner") || null;
  if (["task", "edit", "order"].includes(op)) {
    if (!title) return { error: "Enter a title." };
    if (due && !isValidDate(due)) return { error: "Choose a valid date." };
    if (assignedToId) {
      if (!valid(assignedToId)) return { error: "Choose a team member." };
      const [owner] = await db.select().from(users).where(and(eq(users.id, assignedToId), eq(users.orgId, orgId), eq(users.active, true)));
      if (!owner || owner.role === "staff" && owner.hiddenTabs.includes(op === "order" ? "work-orders" : "calendar")) return { error: "Choose someone with access to this screen." };
    }
  }
  let file;
  if (op === "file") {
    try { file = await saveDocument(orgId, fd.get("file")); }
    catch { return { error: "Choose a PDF, JPEG, PNG or WebP up to 15 MB." }; }
    if (!file) return { error: "Choose a file." };
  }
  const upload = file;
  let target = "";
  const owned = and(eq(p.orgId, orgId), eq(p.key, key));
  const live = and(eq(c.orgId, orgId), eq(c.key, key));
  try {
    target = await db.transaction(async tx => {
      const [event] = await tx.select().from(c).where(live).for("share");
      if (event?.id === id) {
        await tx.insert(p).values({ orgId, ...snapshot(event) }).onConflictDoNothing();
      }
      const [plan] = await tx.select().from(p).where(owned).for("update");
      if (!plan || (id !== plan.id && id !== event?.id)) throw new Invalid(stale);
      const d = plan.details;
      const where = and(owned, eq(p.id, plan.id));
      if (op === "reconnect") {
        if (event || !valid(ref) || user.role !== "admin") throw new Invalid(stale);
        const [next] = await tx.select().from(c).where(and(eq(c.orgId, orgId), eq(c.id, ref))).for("share");
        if (!next || await tx.$count(p, and(eq(p.orgId, orgId), eq(p.key, next.key)))) throw new Invalid("Choose an event without an existing plan.");
        await tx.update(p).set(snapshot(next)).where(where);
        return plan.id;
      }
      if (!event) throw new Invalid(stale);
      const values = { title, assignedToId, due: due || null, teardown: str(fd, "phase") === "teardown" };
      switch (op) {
        case "contact":
          d.contact = str(fd, "contact", 120); d.phone = str(fd, "phone", 50); d.campus = str(fd, "campus", 100); break;
        case "note": {
          const text = str(fd, "text");
          if (!text) throw new Invalid("Add a note first.");
          d.notes = [{ id: randomUUID(), text, by: user.name, at: new Date().toISOString() }, ...d.notes ?? []]; break;
        }
        case "file":
          if (!upload) throw new Invalid("Choose a file.");
          d.files = [...d.files ?? [], { filename: upload.filename, storedName: upload.storedName }]; break;
        case "task":
          await tx.insert(t).values({ ...values, orgId, planId: plan.id }); break;
        case "share": {
          if (!valid(ref)) throw new Invalid("Choose a task.");
          const [other] = await tx.select().from(t).where(and(eq(t.orgId, orgId), eq(t.id, ref)));
          if (!other || other.planId === plan.id) throw new Invalid("Choose another task.");
          d.sharedTasks = [...new Set([...(d.sharedTasks ?? []), ref])]; break;
        }
        case "unshare": d.sharedTasks = d.sharedTasks?.filter(x => x !== ref); break;
        case "edit": case "done": case "remove": {
          if (!valid(ref)) throw new Invalid(stale);
          const ownTask = and(eq(t.orgId, orgId), eq(t.id, ref), eq(t.planId, plan.id));
          if (op === "remove") {
            if (user.role !== "admin") throw new Invalid("Only admins can remove tasks.");
            await tx.delete(t).where(ownTask);
          } else {
            const updated = await tx.update(t).set(op === "done" ? { done: str(fd, "done") === "yes" } : values).where(ownTask).returning({ id: t.id });
            if (!updated.length) throw new Invalid(stale);
          }
          break;
        }
        case "order": case "link": case "unlink": {
          if (hidden.includes("work-orders")) throw new Invalid("Work order access required.");
          if (op === "unlink") { d.orders = d.orders?.filter(x => x !== ref); break; }
          let order = ref;
          if (op === "order") {
            const [created] = await insertWorkOrders(tx, org, user.role === "admin", [
              { title, source: "staff", createdById: user.id, assignedToId, dueDate: due || null, description: str(fd, "description") || null }
            ]);
            order = created.id;
          } else if (!valid(ref) || !(await tx.$count(w, and(eq(w.orgId, orgId), eq(w.id, ref))))) throw new Invalid("Choose a work order.");
          d.orders = [...new Set([...(d.orders ?? []), order])]; break;
        }
        default: throw new Invalid("Unknown event action.");
      }
      await tx.update(p).set({ ...snapshot(event), details: d }).where(where);
      return plan.id;
    });
  } catch (error) {
    if (upload) await removeStored(orgId, upload.storedName);
    if (error instanceof Invalid) return { error: error.message };
    throw error;
  }
  revalidatePath("/events", "layout");
  revalidatePath("/dashboard");
  if (op === "order") revalidatePath("/work-orders");
  redirect("/events/" + target);
}

export async function saveManualEvent(id: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  const { org } = await requireTab("calendar");
  if (id !== null && !valid(id)) return { error: stale };
  const result = await saveManual(await getDb(), org, id, {
    title: str(fd, "title", 200), date: str(fd, "date"), start: str(fd, "start"), end: str(fd, "end"),
    overnight: fd.has("overnight"), allDay: fd.has("allDay"), campus: str(fd, "campus", 100),
    location: str(fd, "location", 200), description: str(fd, "description"),
  });
  if ("error" in result) return { error: result.error };
  revalidatePath("/events", "layout");
  revalidatePath("/dashboard");
  redirect("/events/" + result.planId);
}
