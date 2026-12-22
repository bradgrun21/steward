import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { getDb } from "@/db";
import { getSession } from "@/lib/auth";
import { rateLimited } from "@/lib/form";
import { guideTargets } from "@/lib/guide-data";
import { guideOutline, guideRequest, guideUnits, organizeGuide, organizePrompt } from "@/lib/guide-organize";
import { inventoryScope } from "@/lib/inventory";
import { verifiedInventory } from "@/lib/inventory-data";
import { aiConfigured } from "@/lib/nameplate";

const error = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(request: Request) {
  if (request.headers.get("x-steward-draft") !== "1" || request.headers.get("sec-fetch-site") === "cross-site")
    return error(403, "Open Teach Steward directly and try again.");
  const length = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length <= 0 || length > 24000)
    return error(413, "Use text only, up to 5,000 characters.");
  const session = await getSession();
  if (!session) return error(401, "Sign in again to organize your guide.");
  const gate = inventoryScope(session);
  if (!gate || process.env.STEWARD_TEACH_ENABLED !== "true" || !aiConfigured())
    return error(403, "AI drafting is unavailable for this account.");

  const form = await request.formData().catch(() => null);
  const input = guideRequest.safeParse(form && Object.fromEntries(form));
  if (!input.success) return error(400, "Select a room or equipment and describe the steps in up to 5,000 characters.");
  const { description, kind, targetId, targetType } = input.data;
  if (await rateLimited("teach-guides-" + gate.userId, 6, 60000))
    return error(429, "Wait a minute before organizing another guide or enter the steps yourself.");
  const db = await getDb();
  const scope = await verifiedInventory(db, gate);
  if (!scope || !(await guideTargets(db, scope)).some(t => t.id === targetId && t.type === targetType))
    return error(403, "Choose a room or piece of equipment available to you.");

  const units = guideUnits(description);
  if (units.length > 60 || units.some(unit => unit.length > 400))
    return error(422, "Use a short sentence per action, up to 400 characters each. Split longer guides into separate tasks.");
  try {
    // No site details, target identifiers or user metadata are sent to the provider.
    const response = await new Anthropic({ maxRetries: 0, timeout: 12000 }).messages.parse({
      model: "claude-haiku-5-5", max_tokens: 600,
      output_config: { effort: "low", format: zodOutputFormat(guideOutline) },
      system: organizePrompt,
      messages: [{ role: "user", content: JSON.stringify({ kind, units }) }],
    }, { signal: request.signal });
    const draft = response.stop_reason === "end_turn" && organizeGuide(kind, units, response.parsed_output);
    if (!draft) return error(422, "I couldn’t organize all your words. Try a short sentence per action or edit the steps yourself.");
    return Response.json({ draft });
  } catch (e) {
    const status = e instanceof Anthropic.APIError ? e.status : undefined;
    if (e instanceof Anthropic.APIConnectionTimeoutError)
      return error(504, "Organizing took too long. Try again or enter the steps yourself.");
    if (status === 429 || status === 529) return error(503, "AI is busy. Try again in a minute.");
    if (status === 401 || status === 403 || status === 404)
      return error(502, "Steward needs an administrator to check AI access.");
    return error(502, "AI couldn’t organize your guide. You can still enter steps yourself.");
  }
}
