import { getDb } from "@/db";
import { inventoryScope } from "./inventory";
import { verifiedInventory } from "./inventory-data";

type Access = Parameters<typeof inventoryScope>[0];

// The page and the paid endpoint use the same gate. A site-scoped walk can
// resolve only that building's rooms even if this person manages other sites.
export function walkDraftGate(session: Access, siteId: string | null, env: Record<string, string | undefined> = process.env) {
  if (!env.ANTHROPIC_API_KEY || env.STEWARD_TEACH_ENABLED !== "true" ||
    session.hidden.includes("walkthroughs") || session.hidden.includes("work-orders")) return null;
  const gate = inventoryScope(session, env);
  if (!gate || (siteId && !gate.buildings.some(b => b.id === siteId))) return null;
  return gate;
}

export async function getWalkDraftScope(session: Access, siteId: string | null) {
  const gate = walkDraftGate(session, siteId);
  if (!gate || !await verifiedInventory(await getDb(), gate)) return null;
  return siteId ? { ...gate, buildings: gate.buildings.filter(b => b.id === siteId) } : gate;
}
