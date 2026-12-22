import { and, eq } from "drizzle-orm";
import { schema, type DB } from "@/db";
import { pilotScope } from "./assist-pilot";
import { contextFor, searchRecords } from "./assist-search";
import { PRIORITY_LABEL, STATUS_LABEL } from "./constants";
import { inventoryScope } from "./inventory";

export type StewardReply = {
  matches: { title: string; detail: string; source: string; href?: string }[];
  answer?: string;
  refs?: Record<string, string>;
  error?: string;
  more?: boolean;
};

type Access = Parameters<typeof pilotScope>[0] & { user: { role: "admin" | "staff" } };
type Ask = (question: string) => Promise<StewardReply>;

// Keep the original words for business questions. For an item count the
// approved stock rows already include quantities for each recorded spot.
function recordTerms(text: string) {
  const item = text.replace(/^(?:how many(?: of)?|(?:what(?:['’]s| is) the )?count (?:of|for)|do we have(?: any)?)\s+/i, "");
  if (item === text) return text;
  return item
    .replace(/\s+(?:do we (?:still )?have|have we got|are there|are (?:left|available))\b/i, "")
    .replace(/\s+(?:left|(?:still )?(?:in stock|on hand|available))[?.!]*$/i, "")
    .trim();
}

// Choose a source before searching. A missing shelf item is never a reason
// to send the question to the model or search beyond a selected room.
function businessQuestion(text: string, pilot: boolean) {
  if (/\b(?:where do (?:we|you) (?:keep|store)|stored|stock|on hand|inventory)\b/i.test(text)) return false;
  if (/\b(?:spend|spending|spent|costs?|costliest|expensive|paid|billed|invoices?|bills?|expenses?|prices?|work[ -]?orders?|vendors?|contractors?)\b/i.test(text)) return true;
  if (/\b(?:tickets?|jobs?|requests?|open|overdue|due|pending|oldest|urgent|inspections?|serviced|repairs?|repaired|fixed|warrant(?:y|ies)|history|scheduled|assigned)\b/i.test(text)) return true;
  if (/\b(?:supplies|storage|shelf|shelves|closets?|cabinets?|racks?|bins?|batter(?:y|ies)|tp|toilet paper|liners?|bulbs?|filters?|towels?|trash bags?)\b/i.test(text)) return false;
  if (!pilot) return true; // Preserve ordinary Ask for admins outside the field pilot.
  if (/^(?:where\b|i need\b|find\b)/i.test(text)) return false;
  // Bare names and equipment codes use the pilot index. An admin asking
  // about a group of units, their details or service needs the Ask tools.
  return /^(?:what|which|how|when|who|list|show|give|can|do|are|is)\b/i.test(text) &&
    /\b(?:ac|hvac|rtu[- ]?\d*|units?|equipment|assets?|air conditioners?|serial numbers?|models?|installed|plumbers?|electricians?)\b/i.test(text);
}

export async function readSteward(
  db: DB, session: Access, question: unknown, path: unknown, ask: Ask | null,
  env: Record<string, string | undefined> = process.env,
): Promise<StewardReply> {
  if (!session.user.active || session.user.orgId !== session.org.id) return { matches: [] };
  if (typeof question !== "string" || question.length > 1000 || typeof path !== "string" ||
      path.length > 100 || (path && !contextFor(path))) {
    return { matches: [], error: "Check your search and try again." };
  }
  const text = question.trim();
  if (!text && !path) return { matches: [], error: "Enter a search or question." };

  const order = /^(?:#|(?:wo|work[ -]?order)\s*#?)\s*(\d+)$/i.exec(text);
  if (order) {
    if (path) return { matches: [], error: "Clear the location or equipment filter to look up an order by number." };
    const number = Number(order[1]);
    if (session.hidden.includes("work-orders") || number < 1 || number > 2147483647) return { matches: [] };
    const w = schema.workOrders;
    const [row] = await db.select({ id: w.id, title: w.title, status: w.status, priority: w.priority })
      .from(w).where(and(eq(w.orgId, session.org.id), eq(w.number, number))).limit(1);
    return { matches: row ? [{
      title: `#${number} · ${row.title}`, detail: `${STATUS_LABEL[row.status]} · ${PRIORITY_LABEL[row.priority]} priority`,
      source: "Work order", href: "/work-orders/" + row.id,
    }] : [] };
  }

  const equipment = pilotScope(session, env);
  const inventory = inventoryScope(session, env);
  const pilot = !!equipment || !!inventory;
  if (!path && session.user.role === "admin" && ask && text.length >= 3 && businessQuestion(text, pilot)) {
    return ask(text);
  }
  if (!pilot) return { matches: [] };
  if (text.length > 100) return { matches: [], error: "Use 100 characters or fewer for a record search." };
  const terms = recordTerms(text);
  if (text && !terms) return { matches: [], error: "Include an item name or code." };
  const rows = await searchRecords(db, equipment, inventory, terms, path);
  return { matches: rows.slice(0, 10), more: rows.length > 10 };
}
