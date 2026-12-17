import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ACTIVE_STATUSES, tradesFor } from "./constants";
import { aiConfigured } from "./nameplate";
import { notifyStaff } from "./notify";
import { ruleTriage, type Triage, type TriageInput } from "./triage-rules";

const { workOrders, workOrderEvents, pmTasks, locations, organizations, suggestions } = schema;

// Reads a request that came in by text or the public form and sorts it.
// The trade and location are filled in when they were blank (labels only,
// nothing is sent to anyone). Everything with a consequence (raising the
// priority, putting it on a regular visit, closing it as a repeat) is left
// as a suggestion for a person to accept.

const Reading = z.object({
  trade: z.string().nullable().describe("One of the trades listed, exactly as written, or null when none fits"),
  location: z.string().nullable().describe("The key (like L3) of the place the message is about, or null when it doesn't say"),
  priority: z.enum(["low", "normal", "high", "urgent"]),
  priorityWhy: z.string().nullable().describe("One plain sentence on why it is high or urgent; null for normal or low"),
  visitTask: z.string().nullable().describe("The key (like T2) of a regular visit this could simply wait for, or null"),
  visitWhy: z.string().nullable().describe("One plain sentence on why it can wait for that visit"),
  duplicateOf: z.number().int().nullable().describe("The number of an open request that is clearly the same problem in the same place, or null"),
  duplicateWhy: z.string().nullable(),
});

const INSTRUCTIONS = `You are sorting a maintenance request for a facilities manager. The request arrived by text message or a public form, so it is short and informal. Your reading is shown to the manager as suggestions they accept or dismiss; nothing you say is acted on automatically except filling in a blank trade or location.

Priority: "urgent" is for active damage or danger right now (water flowing, smoke, sparks, gas smell, a door that won't lock, no cooling in a room in use during hot weather). "high" is for something that stops people using a space today. Most requests are "normal". When unsure, choose the lower one.

Regular visit: suggest one only for small routine work the crew on that visit would naturally do (weeds, trimming, a burnt-out bulb on a lighting round, pests on a pest-control visit). A broken or failing piece of equipment does not wait for a visit.

Duplicate: only when it is clearly the same problem in the same place as one of the open requests listed. Two people reporting different toilets are not duplicates.

Use only the trades, place keys, visit keys and request numbers given below. Leave a field null when the message doesn't support it.`;

async function aiTriage(input: TriageInput, places: { id: string; name: string }[]): Promise<Triage | null> {
  const client = new Anthropic({ timeout: 45_000, maxRetries: 1 });
  const context = [
    `Trades: ${input.trades.join(", ")}`,
    places.length ? `Places:\n${places.map((p, i) => `L${i + 1}: ${p.name}`).join("\n")}` : "Places: none set up",
    input.tasks.length ? `Regular visits:\n${input.tasks.map((t, i) => `T${i + 1}: ${t.title}${t.trade ? ` (${t.trade})` : ""}`).join("\n")}` : "Regular visits: none",
    input.openJobs.length
      ? `Open requests:\n${input.openJobs.map((j) => `#${j.number}: ${j.title}${j.description ? ` - ${j.description.slice(0, 160)}` : ""}`).join("\n")}`
      : "Open requests: none",
  ].join("\n\n");
  try {
    const response = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 2000,
      output_config: { effort: "low", format: zodOutputFormat(Reading) },
      system: INSTRUCTIONS,
      messages: [{ role: "user", content: `${context}\n\nThe request:\n<request>\n${input.text.slice(0, 3000)}\n</request>` }],
    });
    const r = response.parsed_output;
    if (response.stop_reason === "refusal" || !r) return null;
    const key = (s: string | null, prefix: string) => (s && new RegExp(`^${prefix}\\d+$`).test(s) ? Number(s.slice(1)) - 1 : -1);
    const task = input.tasks[key(r.visitTask, "T")];
    const dup = input.openJobs.find((j) => j.number === r.duplicateOf);
    const raise = r.priority === "urgent" || r.priority === "high" ? r.priority : null;
    return {
      trade: input.trades.find((t) => t.toLowerCase() === (r.trade ?? "").toLowerCase()) ?? null,
      locationId: places[key(r.location, "L")]?.id ?? null,
      priority: raise,
      priorityWhy: raise ? (r.priorityWhy ?? null) : null,
      taskId: task && !raise ? task.id : null,
      taskWhy: task ? (r.visitWhy ?? null) : null,
      duplicateOfId: dup?.id ?? null,
      duplicateWhy: dup ? (r.duplicateWhy ?? `Reads like #${dup.number} “${dup.title}”, which is still open.`) : null,
    };
  } catch (e) {
    console.error("Request sorting by AI failed; using plain matching.", e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
    return null;
  }
}

export async function triageWorkOrder(orgId: string, workOrderId: string, base?: string): Promise<void> {
  const db = await getDb();
  const [wo] = await db.select().from(workOrders).where(and(eq(workOrders.id, workOrderId), eq(workOrders.orgId, orgId)));
  if (!wo || !ACTIVE_STATUSES.includes(wo.status) || wo.pmTaskId) return;
  const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId));
  const [tasks, openJobs, places] = await Promise.all([
    db
      .select({ id: pmTasks.id, title: pmTasks.title, trade: pmTasks.category, locationId: pmTasks.locationId })
      .from(pmTasks)
      .where(and(eq(pmTasks.orgId, orgId), eq(pmTasks.active, true), eq(pmTasks.compliance, false)))
      .limit(60),
    db
      .select({ id: workOrders.id, number: workOrders.number, title: workOrders.title, description: workOrders.description, locationId: workOrders.locationId, createdAt: workOrders.createdAt })
      .from(workOrders)
      .where(and(eq(workOrders.orgId, orgId), inArray(workOrders.status, ACTIVE_STATUSES), ne(workOrders.id, wo.id)))
      .orderBy(desc(workOrders.createdAt))
      .limit(60),
    db.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.orgId, orgId)).limit(200),
  ]);
  const input: TriageInput = { text: `${wo.title}\n${wo.description ?? ""}`.trim(), locationId: wo.locationId, trades: tradesFor(org), tasks, openJobs };
  const read = aiConfigured() ? await aiTriage(input, places) : null;
  const madeBy = read ? ("ai" as const) : ("rules" as const);
  const t = read ?? ruleTriage(input);

  // labels that were blank
  const fill: { category?: string; locationId?: string } = {};
  const notes: string[] = [];
  if (!wo.category && t.trade) {
    fill.category = t.trade;
    notes.push(`trade set to ${t.trade}`);
  }
  if (!wo.locationId && t.locationId) {
    fill.locationId = t.locationId;
    notes.push(`location set to ${places.find((p) => p.id === t.locationId)?.name}`);
  }
  if (notes.length) {
    await db.update(workOrders).set(fill).where(eq(workOrders.id, wo.id));
    await db.insert(workOrderEvents).values({ orgId, workOrderId: wo.id, userId: null, type: "status", body: `Steward read the request: ${notes.join(", ")}. Change it if that's wrong.` });
  }

  const rows: (typeof suggestions.$inferInsert)[] = [];
  const dup = t.duplicateOfId ? openJobs.find((j) => j.id === t.duplicateOfId) : null;
  if (dup) {
    rows.push({ orgId, workOrderId: wo.id, kind: "duplicate", madeBy, title: `#${wo.number} may repeat #${dup.number}`, detail: t.duplicateWhy, data: { otherId: dup.id, otherNumber: String(dup.number) } });
  }
  if (t.priority && (wo.priority === "normal" || wo.priority === "low")) {
    rows.push({ orgId, workOrderId: wo.id, kind: "priority", madeBy, title: t.priority === "urgent" ? `#${wo.number} looks urgent` : `#${wo.number} looks like high priority`, detail: t.priorityWhy, data: { priority: t.priority } });
  }
  const task = t.taskId && !dup ? tasks.find((x) => x.id === t.taskId) : null;
  if (task) {
    rows.push({ orgId, workOrderId: wo.id, kind: "visit", madeBy, title: `#${wo.number} could go on the “${task.title}” visit`, detail: t.taskWhy, data: { pmTaskId: task.id, task: task.title } });
  }
  if (rows.length) await db.insert(suggestions).values(rows).onConflictDoNothing();
  if (t.priority === "urgent" && rows.some((r) => r.kind === "priority")) {
    await notifyStaff(orgId, null, `Looks urgent: #${wo.number} ${wo.title}`, `${t.priorityWhy ?? "This request reads as urgent."}\n\nIt has not been changed. Open it to decide.${base ? `\n\n${base}/work-orders/${wo.id}` : ""}`);
  }
}

/** Sorts a new request without holding up whoever sent it. */
export function triageSoon(orgId: string, workOrderId: string, base?: string) {
  void triageWorkOrder(orgId, workOrderId, base).catch((e) => console.error("Request sorting failed:", e));
}
