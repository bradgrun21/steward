"use server";

import { randomUUID } from "node:crypto";
import { and, eq, isNull, isNotNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { str, type ActionState } from "@/lib/form";
import { encrypt } from "@/lib/secrets";
import { api, client, asanaId, gid, AsanaError } from "@/lib/asana-api";
import { connection, current, source, linkTask, syncAsana, receive, failure } from "@/lib/asana-sync";

const { asanaConnections: links, asanaItems: items, eventTasks: tasks } = schema;
const uuid = (x: string) => z.uuid().safeParse(x).success;
const inbox = "/events/asana";

export async function asanaAction(op: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const { org, user, home } = await requireAdmin();
  if (home) return { error: "Connect from the organization’s own administrator account." };
  const db = await getDb();
  const orgId = org.id;
  const c = await connection(db, orgId);
  if (c && c.owner !== user.id) return { error: "Only the administrator who connected Asana can manage this inbox." };
  const itemId = str(fd, "item");
  const eventId = str(fd, "event");
  let destination = "";
  let message = "Saved.";
  try {
    if (op === "connect") {
      const token = str(fd, "token", 4096);
      if (!token || /[\r\n]/.test(token)) return { error: "Enter the token from Asana." };
      const me = await api(token).me();
      const ws = me.workspaces?.find(w => w.gid === str(fd, "workspace")) ?? (me.workspaces?.length === 1 ? me.workspaces[0] : null);
      if (!ws || !gid(ws.gid)) return { error: "Enter the workspace ID and token again. Available workspaces: " + (me.workspaces ?? []).map(w => w.name + " (" + w.gid + ")").join(", ") };
      if (c && ws.gid !== c.workspace) return { error: "Switch accounts within the same workspace, or disconnect first." };
      const values = {
        actor: me.gid, account: me.name, workspace: ws.gid, workspaceName: ws.name, secret: encrypt(token), revision: randomUUID(),
        rules: { project: "", assignee: "", following: false, automatic: false, write: false }, lastSync: null, warning: null
      };
      await db.transaction(async tx => {
        if (c) {
          const rows = await tx.update(links).set(values).where(current(c)).returning({ id: links.orgId });
          if (!rows.length) throw new AsanaError("Refresh and try again.");
        } else await tx.insert(links).values({ orgId, owner: user.id, ...values });
        await tx.delete(items).where(and(eq(items.orgId, orgId), isNull(items.taskId)));
        // New credentials must fetch their own accessible comment history.
        await tx.update(items).set({ data: sql`${items.data} - 'comments'` }).where(and(eq(items.orgId, orgId), isNotNull(items.taskId)));
      });
      destination = inbox;
    } else {
      if (!c || str(fd, "revision") !== c.revision) return { error: "Connection changed. Refresh the page." };
      if (op === "disconnect") {
        await db.transaction(async tx => {
          const removed = await tx.delete(links).where(current(c)).returning({ id: links.orgId });
          if (removed.length) await tx.delete(items).where(and(eq(items.orgId, orgId), isNull(items.taskId)));
        });
        destination = inbox;
      } else if (op === "rules" || op === "sync") {
        let selected = c;
        if (op === "rules") {
          const raw = str(fd, "project");
          const project = asanaId(raw, "project");
          const who = str(fd, "assignee");
          const assignee = who === "me" ? c.actor : who;
          if ((raw && !project) || (assignee && !gid(assignee))) return { error: "Check the project link and numeric user ID, or enter me." };
          const rules = { project, assignee, following: fd.has("following"), automatic: !!project && fd.has("automatic"), write: fd.has("write") };
          [selected] = await db.update(links).set({ rules, revision: randomUUID() }).where(current(c)).returning();
          if (!selected) return { error: "Refresh and try again." };
        }
        const warning = await syncAsana(db, selected, org.timezone);
        message = warning || "Checked Asana. Review the inbox below.";
      } else if (op === "import") {
        const id = asanaId(str(fd, "url"));
        const started = new Date();
        const remote = await client(c).task(id, c.workspace);
        const row = await receive(db, c, id, remote, started);
        if (!row.taskId) await db.update(items).set({ dismissed: false }).where(and(source(c), eq(items.id, row.id)));
        destination = inbox + "?item=" + row.id + (uuid(eventId) ? "&event=" + eventId : "");
      } else {
        if (!uuid(itemId)) return { error: "Select a task." };
        const where = and(source(c), eq(items.id, itemId));
        const [row] = await db.select().from(items).where(where);
        if (!row) return { error: "Task no longer available." };
        if (op === "link") {
          if (!uuid(eventId)) return { error: "Choose an event." };
          const target = await linkTask(db, c, itemId, eventId, fd.get("phase") === "teardown",false,{fd,zone:org.timezone});
          destination = "/events/" + target;
        } else if (op === "dismiss" || op === "restore") {
          await db.update(items).set({ dismissed: op === "dismiss" }).where(and(where, isNull(items.taskId)));
          destination = inbox;
        } else if (op === "refresh" || op === "comment" || op === "status") {
          const remote = client(c);
          const started = new Date();
          const data = await remote.task(row.gid, c.workspace);
          if (op !== "refresh") {
            if (!c.rules.write || !row.taskId) return { error: "Enable write access for linked tasks first." };
            if (op === "comment") {
              const text = str(fd, "comment", 3000);
              if (!text) return { error: "Write a comment." };
              await remote.send(row.gid, "comment", user.name + " (Steward): " + text);
              message = "Posted to Asana.";
            } else {
              const [task] = await db.select().from(tasks).where(and(eq(tasks.orgId, orgId), eq(tasks.id, row.taskId)));
              if (!task || str(fd, "status") !== (task.done ? "complete" : "reopen")) return { error: "Status changed. Refresh before confirming." };
              await remote.send(row.gid, task.done ? "complete" : "reopen", "");
              data.completed = task.done;
              message = "Asana status updated.";
            }
          }
          try { data.comments = await remote.comments(row.gid); }
          catch { data.comments = row.data.comments; message += " Comments could not be refreshed."; }
          await receive(db, c, row.gid, data, started);
        } else return { error: "Unknown action." };
      }
    }
  } catch (e) { return { error: failure(e) }; }
  revalidatePath("/events", "layout");
  revalidatePath("/dashboard");
  if (destination) redirect(destination);
  return { ok: message };
}
