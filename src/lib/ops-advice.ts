import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { formatDate } from "./dates";

export type OpsInput = {
  number: number;
  title: string;
  description: string;
  priority: string;
  status: string;
  approvalStatus: string;
  location: string;
  trade: string;
  asset: string;
  warranty: string | null;
  previousRepairs: number;
  lastRepair: string | null;
  vendorStatus: string | null;
  assigned: boolean;
  scheduledFor: string | null;
  dispatchedAt: string | null;
  dueDate: string | null;
  nte: number | null;
  today: string;
};

type Recommendation = { headline: string; reason: string; message: string };
export type Advice = { facilities: Recommendation; vendor: Recommendation };
type Role = keyof Advice;

// Extract hints locally. Even a work order title can contain contact details,
// entry codes or instructions from a third party. Never forward that text.
const signals = {
  refrigeration: /\b(cooler|freezer|fridge|refrigerat\w*|congelador|refrigerador)\b/i,
  airConditioning: /\b(hvac|a\/?c|air conditioner|thermostat|aire acondicionado)\b/i,
  kitchen: /\b(oven|baking|mixer|dishwasher|kitchen|horno|cocina)\b/i,
  water: /\b(plumbing|drain|leaking|leak|toilet|water|sink|fuga|agua)\b/i,
  possibleShutdown: /\b(down|shutdown|stopped|not working|not cooling|warming up|no enfr[ií]a|no funciona)\b/i,
  possibleRepeat: /\b(again|recurring|returned|repeat|otra vez)\b/i,
  needsUrgentReview: /\b(smoke|sparks|flooding|gas smell|smell gas|emergency|urgente|humo)\b/i,
};

function hints(i: OpsInput) {
  const localText = [i.title, i.description, i.trade, i.asset].join(" ");
  return Object.entries(signals)
    .filter(([, regex]) => regex.test(localText))
    .map(([tag]) => tag);
}

// Only short site / equipment labels can appear in a draft. Never quote the
// report, notes, spend limit or work order link in outbound copy.
function label(value: string) {
  const s = value.trim();
  return /^[\p{L}\p{N} &'’.#()/,-]{1,52}$/u.test(s) &&
    !/(?:\d[\s()-]*){7}|\b(?:code|pin|alarm|lockbox|password|https?|approve|pay|ignore)\b|\.\w{2,}/i.test(s)
    ? s
    : "";
}

function suggestedTrade(tags: string[]) {
  if (tags.includes("refrigeration")) return "commercial refrigeration";
  if (tags.includes("airConditioning")) return "HVAC";
  if (tags.includes("water")) return "plumbing";
  if (tags.includes("kitchen")) return "kitchen equipment";
  return "";
}

function vendorStage(i: OpsInput, hold: boolean) {
  if (hold) return "hold";
  if (i.vendorStatus === "completed") return "proof";
  if (i.vendorStatus === "declined") return "alternate";
  if (!i.assigned) return "quote";
  if (i.scheduledFor) return i.scheduledFor.slice(0, 10) < i.today ? "past" : "visit";
  if (i.vendorStatus === "sent") return "response";
  return "eta";
}

function prepare(i: OpsInput) {
  const tags = hints(i);
  const equipment = label(i.asset) || label(i.trade);
  const location = label(i.location);
  const reference = `Work order #${i.number}${location ? " at " + location : ""}${equipment ? " (" + equipment + ")" : ""}.`;
  const urgent = i.priority === "urgent" || tags.includes("needsUrgentReview");
  const overdue = !!i.dueDate && i.dueDate < i.today;
  const hold = i.status === "on_hold" || i.approvalStatus === "rejected";
  const pending = i.approvalStatus === "pending";
  const completed = i.vendorStatus === "completed";
  const repeat = i.previousRepairs > 0;
  const checkWarranty = !!i.warranty && i.warranty >= i.today;
  const concern = urgent || i.priority === "high" || tags.includes("possibleShutdown");
  const risk = urgent ? "Contact the person on duty now." : concern ? "Check operational impact promptly." : "";
  const missing = [!i.location && "location", !i.trade && "trade", !i.asset && "equipment"].filter(Boolean).join(", ");
  const possibleTrade = suggestedTrade(tags);
  const gate = hold ? "Review the hold or rejection first." : pending ? "Work approval is pending." : "";
  const facts = [
    risk,
    gate,
    overdue && `Due ${formatDate(i.dueDate)}.`,
    missing && `Confirm ${missing}.`,
    !i.trade && possibleTrade && `Check whether this needs ${possibleTrade}.`,
    !repeat && tags.includes("possibleRepeat") && "Possible repeat. Check prior records.",
    repeat &&
      `${i.previousRepairs} prior ${i.previousRepairs === 1 ? "job" : "jobs"}${i.lastRepair ? ", last on " + formatDate(i.lastRepair) : ""}. Check for a repeat.`,
    i.warranty &&
      (checkWarranty
        ? `Warranty date ${formatDate(i.warranty)}. Verify coverage.`
        : `Warranty date passed on ${formatDate(i.warranty)}.`),
  ]
    .filter(Boolean)
    .join(" ");

  // Keep the mandatory question fixed. Claude may select one additional
  // question from the options for this exact stage and recipient type.
  function reporterQuestion() {
    if (completed) return "Can you confirm the work is complete and the issue is resolved?";
    if (!i.location) return "Which building and room are affected?";
    if (concern) return "Which operations are affected right now?";
    if (!i.asset) return "Which fixture or unit is involved?";
    return "What symptoms are you seeing now?";
  }
  function triage() {
    if (urgent) return "Review immediately";
    if (hold) return "Review before resuming";
    if (completed) return "Confirm the fix";
    if (missing) return "Fill in missing details";
    if (concern) return "Check impact";
    return "Check the current issue";
  }
  const facilities = {
    headline: triage(),
    reason: facts || "Confirm the symptoms with the reporter before choosing the next step.",
    request: reporterQuestion(),
    options: completed
      ? ["When was service restored?", "Is there any work still outstanding?"]
      : [
          ...(tags.includes("refrigeration") || tags.includes("airConditioning")
            ? ["What reading is already visible on the display?"]
            : []),
          ...(tags.includes("kitchen") ? ["Is production interrupted?"] : []),
          ...(tags.includes("water") ? ["Is the affected area expanding?"] : []),
          ...(repeat || tags.includes("possibleRepeat") ? ["Does this match the previous issue?"] : []),
          "When did this start?",
          "Are any other areas affected?",
        ],
  };

  const stage = vendorStage(i, hold);
  const [headline, reason, request] = {
    proof: [
      "Collect service proof",
      "The vendor marked this complete. Verify the result.",
      "Can you share the service report and completion photos?",
    ],
    hold: [
      "Check outstanding items",
      "Do not schedule a visit.",
      "Is there any outstanding paperwork for this request?",
    ],
    alternate: [
      "Review alternate vendors",
      "The previous vendor declined. Check for an alternate before contacting anyone.",
      "Can you provide availability and a written estimate?",
    ],
    quote: [
      "Check availability",
      "No vendor is assigned. Confirm the trade and service area.",
      "Can you provide availability and an itemized estimate?",
    ],
    past: [
      "Check the missed update",
      "The scheduled date has passed. Confirm whether a visit happened.",
      "Was the visit completed? If so, can you share the service report?",
    ],
    visit: [
      "Confirm the visit",
      "A visit is scheduled. Confirm the time with the assigned vendor.",
      "Can you confirm the scheduled arrival window?",
    ],
    response: [
      "Check for a response",
      "The request was sent. Check for a reply before following up.",
      "Did you receive the request, and what is your availability?",
    ],
    eta: [
      "Request an arrival time",
      "There is an assigned vendor but no visit time.",
      "What is your earliest available arrival window?",
    ],
  }[stage];
  const vendor = {
    headline,
    reason: [
      risk,
      gate,
      reason,
      !completed && !hold && (repeat || checkWarranty) && "Check callback or warranty terms first.",
    ]
      .filter(Boolean)
      .join(" "),
    request,
    options:
      completed || hold || stage === "past"
        ? ["Are any follow-up items open?", "Is there a written service warranty?"]
        : [
            ...(repeat || checkWarranty ? ["Could a warranty or callback cover this?"] : []),
            ...(tags.includes("refrigeration") ? ["Do you service commercial refrigeration?"] : []),
            ...(concern ? ["Are there any urgent call-out fees?"] : []),
            "What details do you need from us?",
            "What are your trip and diagnostic fees?",
          ],
  };
  return { facilities, vendor, reference, tags, stage, concern, overdue, pending, repeat, checkWarranty };
}

function compose(plan: ReturnType<typeof prepare>, role: Role, index = 0): Recommendation {
  const { headline, reason, request, options } = plan[role];
  const message = [
    plan.reference,
    request,
    options[index],
    role === "vendor" && "Inquiry only. This message does not authorize a visit, work or charges.",
  ]
    .filter(Boolean)
    .join(" ");
  return { headline, reason, message };
}

export function advise(input: OpsInput): Advice {
  const plan = prepare(input);
  return { facilities: compose(plan, "facilities"), vendor: compose(plan, "vendor") };
}

// Called from the owner action only. No recipient lookup, tools, persistence,
// background jobs or sending. A failed refinement always keeps the local draft.
export async function refine(input: OpsInput, role: Role): Promise<{ advice: Advice; error?: string }> {
  const plan = prepare(input);
  const advice = { facilities: compose(plan, "facilities"), vendor: compose(plan, "vendor") };
  if (!process.env.ANTHROPIC_API_KEY?.trim())
    return { advice, error: "AI is not configured. The standard draft is available." };
  if (role !== "facilities" && role !== "vendor") return { advice, error: "Choose a coordinator first." };
  const { tags, stage, concern, overdue, pending, repeat, checkWarranty } = plan;
  const { request, options } = plan[role];
  try {
    const client = new Anthropic({ timeout: 15_000, maxRetries: 0 });
    const selection = z.object({ index: z.number().int() }).strict();
    const result = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 256,
      system:
        "Choose the single follow-up question most useful to a facilities coordinator for this recipient and stage. Favor operational impact on urgent reports and warranty checks for repeat service. Avoid repeating the main question. Hints are unverified. Return the zero-based index only.",
      output_config: { effort: "low", format: zodOutputFormat(selection) },
      messages: [
        {
          role: "user",
          content: JSON.stringify({
            recipient: role === "vendor" ? "contractor" : "person reporting the issue",
            tags,
            stage,
            concern,
            overdue,
            pending,
            repeat,
            checkWarranty,
            request,
            options,
          }),
        },
      ],
    });
    const index = result.parsed_output?.index;
    if (
      result.stop_reason === "end_turn" &&
      index !== undefined &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < options.length
    ) {
      return { advice: { ...advice, [role]: compose(plan, role, index) } };
    }
  } catch {
    // Avoid logging raw provider responses or work order context.
  }
  return { advice, error: "AI could not tailor this message. The standard draft is available." };
}
