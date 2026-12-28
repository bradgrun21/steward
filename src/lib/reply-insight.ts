import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { Advice } from "./ops-advice";
import { money } from "./watchdog-rules";

const kinds = ["available", "declined", "arriving", "delayed", "completed", "estimate", "unclear"] as const;
type ReplyKind = (typeof kinds)[number];
export type ReplyInsight = {
  kind: ReplyKind;
  summary: string;
  timing: string | null;
  amounts: { label: string; cents: number }[];
  source: "rules" | "ai";
};

const charges = {
  total: /total(?: cost| price)?|all[- ]in|altogether|out the door|en total|todo incluido/,
  "service call":
    /service[- ](?:call|fee|charge)|trip(?: charge| fee)?|call[- ]out(?: fee)?|diagnostic(?: fee)?|to (?:come out|show up|diagnose)|visita|salida|diagn[oó]stico/,
  parts: /parts|materials|piezas|refacciones|materiales/,
  labor: /labor|mano de obra/,
  estimate: /estimate|quote|repair|fix|cost|price|presupuesto|cotizaci[oó]n|reparaci[oó]n|cuesta|costo/,
};
const amountContexts = Object.entries(charges).map(([label, pattern]) => ({
  label,
  before: new RegExp(
    "\\b(?:" +
      pattern.source +
      ")(?: (?:fee|charge|is|of|at|would be|comes to|will be|about|es|de|cuesta|ser[ií]a|son))*[ :=-]*$",
    "i",
  ),
  after: new RegExp("^ *(?:(?:for|to|por|de|en) (?:the |la )?)?(?:" + pattern.source + ")\\b", "i"),
}));

function prices(text: string) {
  const amounts: ReplyInsight["amounts"] = [];
  // Without a currency marker require a nearby price label. Never add line items,
  // substitute a trip fee for a repair total, or treat arbitrary IDs as prices.
  const token =
    /(\$ *|\busd +)?\b(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{1,2}))?(?!\d|[.,]\d)( *(?:usd|dollars?|bucks|d[oó]lares)\b)?/gi;
  for (const match of text.matchAll(token)) {
    const [value, sign, dollars, fraction, currency] = match;
    const left = text.slice(Math.max(0, match.index - 50), match.index);
    const right = text.slice(match.index + value.length, match.index + value.length + 45);
    const context = amountContexts.find((p) => p.before.test(left) || p.after.test(right));
    if (
      !sign &&
      !currency &&
      (!context ||
        /\b(?:by|at|eta|las) *$/i.test(left) ||
        /[#\d/:.-]$/.test(left) ||
        /^(?:[-/:]\d|\w| *(?:am|pm|min\w*|hours?|days?|%))\b/i.test(right))
    )
      continue;
    const cents = Number(dollars.replaceAll(",", "")) * 100 + Number((fraction ?? "").padEnd(2, "0"));
    if (Number.isSafeInteger(cents)) amounts.push({ label: context?.label ?? "amount", cents });
  }
  return amounts;
}

// Preserve the sender's clock and calendar wording. Never infer AM/PM, a date
// from a relative day, or which of several proposed windows is current.
const day =
  /\b(?:day after tomorrow|(?:today|tomorrow)(?: morning| afternoon| evening)?|tonight|this (?:morning|afternoon|evening)|(?:next )?(?:mon|tues?|wed|thu(?:rs)?|fri|sat|sun)(?:day)?|wednesday|saturday|hoy|pasado mañana|mañana|esta (?:tarde|noche)|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?:\/(?:20)?\d{2})?)\b/gi;
const clock = /(?:[01]?\d|2[0-3])(?::[0-5]\d)?(?: *[ap]\.?m\.?)?/i;
const clockWindow = new RegExp(
  "\\b(?:(?:between |entre |from |de )?" +
    clock.source +
    " *(?:-|–|to|and|a|y) *" +
    clock.source +
    "|" +
    clock.source +
    "|noon|midnight|mediod[ií]a)(?![\\w:/])",
  "gi",
);
const relative = /\b(?:in |en )?(?:\d{1,3}|an?|una?) *(?:min(?:ute)?s?|m|hours?|hrs?|minutos?|horas?)\b/gi;

function times(text: string) {
  const dates = Array.from(text.matchAll(day), (m) => m[0]);
  const durations = Array.from(text.matchAll(relative), (m) => m[0]);
  const clocks = [];
  for (const m of text.matchAll(clockWindow)) {
    const left = text.slice(0, m.index);
    const right = text.slice(m.index + m[0].length);
    if (/[$#/]\s*$|\d[:.]$/.test(left) || /^[-/]\d|^\.\d/.test(right)) continue;
    if (
      /^\d+$/.test(m[0]) &&
      !/\b(?:at|by|around|before|after|about|eta|there|until|do|make|las|or|como a) *:? *$/i.test(left) &&
      left.trim() &&
      !dates.some((d) => left.trimEnd().endsWith(d))
    )
      continue;
    if (/^ *(?:m|min\w*|hours?|hrs?|horas?|dollars?|bucks|usd|%)\b/i.test(right)) continue;
    if (/^ *(?:service call|total)\b/i.test(right) && !/\b(?:at|by|there|las)\s*$/i.test(left)) continue;
    clocks.push(m[0].replace(/\.$/, ""));
  }
  const conflict = dates.length > 1 || clocks.length > 1 || (!clocks.length && durations.length > 1);
  const timing = conflict ? null : [...dates, ...(clocks.length ? clocks : durations)].join(" ") || null;
  return { timing, conflict };
}

const ambiguous = /(?:^| )(?:0?[1-9]|1[012])(?::\d\d)?$/;
const descriptions: Record<ReplyKind, string> = {
  available: "The contractor suggests a possible visit.",
  declined: "The contractor appears unavailable.",
  arriving: "The contractor reports travel or arrival. Verify with the site.",
  delayed: "The contractor reports a delay. Verify the revised arrival window.",
  completed: "The contractor reports completion. Verify the result before closing.",
  estimate: "The contractor mentions pricing.",
  unclear: "Check the original and clarify the reply.",
};

function read(body: string) {
  const original = body.slice(0, 4000).replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
  const amounts = prices(original);
  const { timing, conflict } = times(original);
  // JS word boundaries are ASCII-based, including at the end of "llegué".
  const text = original.normalize("NFD").replace(/\p{M}/gu, "");
  const declined =
    /\b(?:can(?:not|'?t| not)|not going to make|unable|unavailable|not available|booked (?:up|solid)|decline|won't make|no (?:puedo|podemos|disponible|voy a poder))\b/i.test(
      text,
    );
  const delayed =
    /\b(?:late|behind|delay\w*|reschedule|running over|atrasad[oa]s?|retras[oa]|voy tarde|demor[ao])\b/i.test(
      text,
    );
  const arriving =
    /\b(?:on (?:my|our|the) way|(?:min(?:ute)?s?|hours?) (?:away|out)|en route|omw|headed (?:there|over)|arriv(?:ing|ed)|on[- ]?site|i'm here|en camino|voy para alla|ya llegue)\b/i.test(
      text,
    );
  const future =
    /\b(?:can|could|will|would|should|may|might|I'll|we'll|going to|needs? to|waiting to) [^.!?]{0,30}\b(?:done|finished|fixed|repaired|completed)\b/i.test(
      text,
    );
  const completed =
    !future &&
    /\b(?:fixed|repaired|completed|finished|done|working again|all set|ya quedo|termine|reparado|arreglado|ya funciona)\b/i.test(
      text,
    );
  const available =
    !future &&
    (/\b(?:available|can (?:be|come|make|do|stop|take|swing|go|get|send)|works for (?:us|me)|(?:will|'ll) be there|be there|puedo|podemos|disponible|llego|llegamos)\b/i.test(
      text,
    ) ||
      (!!timing && (/\b(?:eta|at|by|a las|there|tomorrow|manana)\b/i.test(text) || original === timing)));
  const negated =
    /\b(?:not (?:yet |all )?(?:fixed|done|complete\w*|finished|working|repaired|on|late)|isn'?t|haven'?t|no (?:quedo|esta|he terminado))\b/i.test(
      text,
    );
  const corrected = /\b(?:correction|actually|instead|scratch that|i meant|quise decir|mejor|not \$?\d+)\b/i.test(
    text,
  );
  const conflictingOffer = declined && /\b(?:but|pero|however)\b.*\b(?:can|available|puedo|podemos)\b/i.test(text);
  const options: ReplyKind[] = [];
  if (
    conflict ||
    negated ||
    corrected ||
    conflictingOffer ||
    (declined && (arriving || completed)) ||
    (completed && (arriving || delayed)) ||
    (completed && text.includes("?"))
  ) {
    options.push("unclear");
  } else if (declined) {
    options.push("declined");
  } else {
    if (delayed) options.push("delayed");
    if (arriving) options.push("arriving");
    if (completed) options.push("completed");
    if (available && !options.length) options.push("available");
    if (amounts.length && !completed) options.push("estimate");
    if (!options.length) options.push("unclear");
  }
  const details = [
    conflict && "Multiple times or dates mentioned.",
    timing && "The text mentions " + timing + ".",
    timing && ambiguous.test(timing) && "Confirm the day and AM or PM.",
    amounts.length &&
      "Reported pricing includes " + amounts.map((a) => a.label + " " + money(a.cents)).join(", ") + ".",
  ]
    .filter(Boolean)
    .join(" ");
  function result(kind: ReplyKind, source: ReplyInsight["source"]): ReplyInsight {
    return { kind, timing, amounts, source, summary: [descriptions[kind], details].filter(Boolean).join(" ") };
  }
  return { result, options, amounts };
}

export function localInsight(body: string): ReplyInsight {
  const { result, options } = read(body);
  return result(options[0], "rules");
}

// Only mixed intents need a tie-breaker. Send closed vocabulary signals, never
// the reply, dates, amounts, names, work order numbers, or contact details.
export async function analyzeReply(body: string): Promise<ReplyInsight> {
  const { result, options, amounts } = read(body);
  const fallback = result(options[0], "rules");
  if (options.length < 2 || !process.env.ANTHROPIC_API_KEY?.trim()) return fallback;
  try {
    const client = new Anthropic({ timeout: 4000, maxRetries: 0 });
    const selection = z.object({ kind: z.enum(kinds) }).strict();
    const response = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 128,
      system:
        "Select the strongest supported contractor reply intent from options only. Prioritize active delays and arrivals, then a full repair estimate over tentative availability. A service call fee alone is not a full estimate.",
      output_config: { effort: "low", format: zodOutputFormat(selection) },
      messages: [
        { role: "user", content: JSON.stringify({ options, fees: [...new Set(amounts.map((a) => a.label))] }) },
      ],
    });
    const kind = response.parsed_output?.kind;
    if (response.stop_reason === "end_turn" && kind && options.includes(kind)) return result(kind, "ai");
  } catch {
    // Network, validation and provider failures retain the local interpretation.
  }
  return fallback;
}

function reviewCost(amounts: ReplyInsight["amounts"], nte: number | null) {
  if (!amounts.length) return "";
  const fee = amounts.find((a) => a.label === "service call");
  const total = amounts.some((a) => a.label === "total");
  const review = fee
    ? total
      ? "Check whether the total includes the service call."
      : "Verify what the " + money(fee.cents) + " service call covers."
    : "Verify the itemized total.";
  if (nte === null) return review + " No spending limit is set.";
  const limit = money(nte * 100);
  // When the fee and the total are both high, surface the total first.
  const over =
    amounts.find((a) => a.label === "total" && a.cents > nte * 100) ?? amounts.find((a) => a.cents > nte * 100);
  if (over) return money(over.cents) + " is over this job's " + limit + " limit. " + review;
  return review + " No individual amount exceeds " + limit + ".";
}

export function replyAdvice(info: ReplyInsight, number: number, nte: number | null): Advice {
  // Keep private cost comparisons and the contractor's original words out of
  // both outbound drafts. An approval to send never authorizes work or spend.
  const reference = "Work order #" + number + ". ";
  // A relative date may be stale when an owner opens the draft. Echo only a
  // validated clock value and ask for the day rather than implying a booking.
  const proposed = info.timing?.match(/(?:^| )((?:[01]?\d|2[0-3])(?::[0-5]\d)?(?: *[ap]\.?m\.?)?)$/i)?.[1];
  const singleTime = proposed && !/\d.*(?:-|–|to|and|a|y) *\d/i.test(info.timing ?? "") ? proposed : null;
  const clarify = singleTime
    ? "You mentioned " +
      singleTime +
      ". Which day" +
      (ambiguous.test(singleTime) ? ", and is that AM or PM?" : " would that be?")
    : "Please confirm the proposed day and arrival window, including AM or PM.";
  const messages: Record<ReplyKind, [string, string, string]> = {
    available: [
      "Check the proposed visit",
      singleTime
        ? "The contractor mentioned " +
          singleTime +
          " for a possible visit. Could that work once the exact day and time are confirmed?"
        : "The contractor suggested a possible visit. What access windows work for you?",
      clarify,
    ],
    declined: [
      "Review alternatives",
      "The contractor may be unavailable. How is this affecting operations now?",
      "Can you confirm whether you need to decline this job or have an alternative time?",
    ],
    arriving: [
      "Verify arrival",
      "The contractor reports being on the way or on site. Have they arrived?",
      "Please confirm your expected or actual arrival time at the site.",
    ],
    delayed: [
      "Verify the delay",
      "The contractor reports a delay. What is the latest access window that would work for you?",
      "What is the revised arrival day and time, including AM or PM?",
    ],
    completed: [
      "Verify the repair",
      "The contractor reports completion. Can you confirm the issue is resolved or describe what is still wrong?",
      "Please send the service report, itemized invoice and any warranty details.",
    ],
    estimate: [
      "Review the estimate",
      "The contractor has replied. Is the issue still affecting operations, and when could the site allow access?",
      (singleTime ? clarify : "What work and timing do you propose?") +
        " Please itemize the total, including parts, labor and any service call fee.",
    ],
    unclear: [
      "Clarify the reply",
      "What is the current status of the issue? Has a contractor visited?",
      "Could you clarify the job status, any proposed timing and outstanding work?",
    ],
  };
  const [headline, manager, question] = messages[info.kind] ?? messages.unclear;
  const cost = reviewCost(info.amounts, nte);
  const pricing =
    cost && !["estimate", "completed", "declined"].includes(info.kind)
      ? info.amounts.length === 1 && info.amounts[0].label === "service call"
        ? " What does the fee cover, and is it credited toward repairs?"
        : " Does the itemized total include any service call fee?"
      : "";
  // The owner sees a separate list of the original timing and price facts.
  const next =
    info.kind === "estimate"
      ? ""
      : info.kind === "available" && singleTime && ambiguous.test(singleTime)
        ? "Confirm the day and AM or PM for the proposed visit."
        : descriptions[info.kind];
  return {
    facilities: {
      headline,
      reason: descriptions[info.kind] ?? descriptions.unclear,
      message: reference + manager,
    },
    vendor: {
      headline: cost ? "Check pricing and scope" : headline,
      reason: [next, cost, "Review and approve any reply before sending."].filter(Boolean).join(" "),
      message: reference + question + pricing + " This message does not authorize a visit, work or charges.",
    },
  };
}
