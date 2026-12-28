import { eventsEnabled, eventsPausedMessage } from "./events-switch";
import { requester } from "./requester";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { isStaff } from "./queries";
import { z } from "zod";
import { schema, type DB } from "@/db";
import type { AsanaData, AsanaConnection, Organization } from "@/db/schema";
import { AsanaError } from "./asana-api";
import { current, source, linkTask } from "./asana-sync";
import { destination } from "./asana-routing";
import { insertWorkOrders } from "./work-orders";
import { str } from "./form";
import { isValidDate } from "./dates";

export function version(d: AsanaData) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        d.title,
        d.notes,
        d.due,
        d.completed,
        d.projects,
        d.assignee,
        d.projectIds,
        d.assigneeId,
        d.recurringReview,
      ]),
    )
    .digest("hex");
}
const {
  asanaConnections,
  asanaItems: items,
  users,
  locations,
  pmTasks,
  walkthroughs,
} = schema;
const kinds = z.enum([
  "order",
  "event",
  "inspection",
  "maintenance",
  "walkthrough",
]);
export async function approve(
  db: DB,
  c: AsanaConnection,
  org: Organization,
  fd: FormData,
) {
  if (!eventsEnabled) throw new AsanaError(eventsPausedMessage);
  const orgId = c.orgId;
  const kind = kinds.safeParse(str(fd, "kind")).data;
  if (orgId !== org.id || !kind || fd.get("approved") !== "yes")
    throw new AsanaError(
      "Confirm the classification and details before saving.",
    );
  return db.transaction(async (tx) => {
    const [connection] = await tx
      .select()
      .from(asanaConnections)
      .where(and(current(c), eq(asanaConnections.owner, c.owner)))
      .for("share");
    if (!connection)
      throw new AsanaError("Connection changed. Refresh and review again.");
    const where = and(source(c), eq(items.id, str(fd, "item")));
    const [row] = await tx.select().from(items).where(where).for("update");
    if (!row || version(row.data) !== fd.get("version"))
      throw new AsanaError(
        "Source changed. Refresh and review the latest task.",
      );
    if (
      fd.has("resolveRecurring") &&
      (kind !== "event" ||
        !row.data.recurringReview ||
        row.refreshed.getTime() !== connection.lastSync?.getTime() ||
        row.taskId ||
        fd.has("relink"))
    )
      throw new AsanaError("Refresh the inbox and review the latest match.");
    const relink = fd.get("relink") === "yes";
    if (
      relink
        ? !row.taskId || kind !== "event" || row.taskId !== fd.get("linked")
        : row.taskId || row.approval || row.dismissed
    )
      throw new AsanaError("Already reviewed or dismissed. Refresh this task.");
    const title = str(fd, "title", 200),
      notes = str(fd, "notes", 12000);
    if (!relink && !title) throw new AsanaError("Enter a title.");
    const due = str(fd, "due") || null,
      assignedToId = str(fd, "owner") || null,
      locationId = str(fd, "location") || null;
    if (due && !isValidDate(due)) throw new AsanaError("Check the date.");
    if (assignedToId) {
      const [u] = await tx
        .select()
        .from(users)
        .where(
          and(
            eq(users.id, assignedToId),
            eq(users.orgId, orgId),
            eq(users.active, true),
            isStaff,
          ),
        );
      const tab =
        kind === "event"
          ? "calendar"
          : kind === "order"
            ? "work-orders"
            : kind === "inspection"
              ? "compliance"
              : "maintenance";
      if (!u || (u.role === "staff" && u.hiddenTabs.includes(tab)))
        throw new AsanaError("Choose an active staff member with access.");
    }
    if (locationId) {
      const [loc] = await tx
        .select()
        .from(locations)
        .where(and(eq(locations.id, locationId), eq(locations.orgId, orgId)));
      if (!loc || (kind === "walkthrough" && loc.parentId))
        throw new AsanaError("Choose a valid location.");
    }
    let id: string;
    if (kind === "event") {
      const [event, planned] = fd.has("resolveRecurring")
        ? str(fd, "choice").split("/")
        : [str(fd, "event"), ""];
      if (fd.has("resolveRecurring")) {
        if (!z.uuid().safeParse(planned).success)
          throw new AsanaError("Choose a checklist date.");
        fd.set("planned", planned);
      }
      if (!z.uuid().safeParse(event).success)
        throw new AsanaError("Select an event from the search results.");
      id = await linkTask(
        tx,
        c,
        row,
        event,
        fd.get("phase") === "teardown",
        str(fd, "category", 60) || null,
        { fd, zone: org.timezone },
        { title, due, assignedToId },
      );
    } else if (kind === "order") {
      const priority = z
        .enum(["low", "normal", "high", "urgent"])
        .parse(str(fd, "priority"));
      const contact = requester(fd);
      if (!contact)
        throw new AsanaError(
          "Check the email and US mobile number. Text consent requires a number.",
        );
      const [order] = await insertWorkOrders(tx, org, true, [
        {
          ...contact,
          asanaItemId: row.id,
          title,
          description: notes,
          source: "staff",
          priority,
          createdById: c.owner,
          assignedToId,
          locationId,
          dueDate: due,
        },
      ]);
      id = order.id;
    } else if (kind === "walkthrough") {
      const [walk] = await tx
        .insert(walkthroughs)
        .values({
          orgId,
          name: title,
          siteId: locationId,
          createdById: c.owner,
        })
        .returning();
      id = walk.id;
    } else {
      const intervalValue = Number(fd.get("interval"));
      const intervalUnit = z
        .enum(["day", "week", "month", "year"])
        .safeParse(fd.get("unit")).data;
      if (
        !due ||
        !intervalUnit ||
        !Number.isInteger(intervalValue) ||
        intervalValue < 1 ||
        intervalValue > 1000
      )
        throw new AsanaError("Set a due date and repeat interval.");
      const [pm] = await tx
        .insert(pmTasks)
        .values({
          orgId,
          title,
          instructions: notes,
          assignedToId,
          locationId,
          compliance: kind === "inspection",
          requiresDocument: fd.has("report"),
          intervalValue,
          intervalUnit,
          nextDueDate: due,
          leadDays: 0,
        })
        .returning();
      id = pm.id;
    }
    const approval = {
      kind,
      id,
      title: relink ? (row.approval?.title ?? row.data.title) : title,
      notes: relink ? (row.approval?.notes ?? row.data.notes) : notes,
      by: c.owner,
      at: new Date().toISOString(),
    };
    await tx.update(items).set({ approval, dismissed: true }).where(where);
    return destination(kind, id);
  });
}

export async function deferReview(
  db: DB,
  c: AsanaConnection,
  id: string,
  stamp: string,
  dismissed: boolean,
) {
  if (!eventsEnabled) throw new AsanaError(eventsPausedMessage);
  await db.transaction(async (tx) => {
    const [connection] = await tx
      .select()
      .from(asanaConnections)
      .where(and(current(c), eq(asanaConnections.owner, c.owner)))
      .for("share");
    const where = and(source(c), eq(items.id, id));
    const [row] = await tx.select().from(items).where(where).for("update");
    if (
      !connection ||
      !row?.data.recurringReview ||
      row.dismissed ||
      row.taskId ||
      row.approval ||
      version(row.data) !== stamp ||
      row.refreshed.getTime() !== connection.lastSync?.getTime()
    )
      throw new AsanaError("Refresh the inbox and review the latest match.");
    const data = { ...row.data };
    delete data.recurringReview;
    await tx.update(items).set({ data, dismissed }).where(where);
  });
}
