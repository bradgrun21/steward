import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { Advice } from "./ops-advice";
import { addDays } from "./dates";
import { money } from "./watchdog-rules";

const kinds = ["available", "declined", "arriving", "delayed", "completed", "estimate", "unclear"] as const;
type ReplyKind = (typeof kinds)[number];
export type ReplyInsight = {
  kind: ReplyKind;
  summary: string;
  timing: string | null;
  amounts: { label: string; cents: number }[];
  serviceIncluded?: boolean;
  onSite?: boolean;
  timeOnly?: boolean;
  facilitiesChecked?: true;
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

// Preserve the sender's wording in the record. Only the draft can resolve a
// relative day, using the original receipt time and this job's time zone.
const day =
  /\b(?:day after tomorrow|(?:today|tomorrow)(?: morning| afternoon| evening)?|tonight|this (?:morning|afternoon|evening)|(?:next )?(?:mon|tues?|wed|thu(?:rs)?|fri|sat|sun)(?:day)?|wednesday|saturday|hoy|pasado mañana|mañana|esta (?:mañana|tarde|noche)|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?:\/(?:20)?\d{2})?)\b/gi;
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

const correction = /\b(?:correction|actually|instead|scratch that|i meant|quise decir|mejor|not \$?\d+)\b/i;
const unresolved =
  /\b(?:not (?:yet |all |fully |completely )?(?:fixed|done|complete\w*|finished|working|cooling|repaired|resolved|running)|still (?:broken|down|leaking|warm|hot|out|having (?:the )?(?:same )?(?:issue|problem))|(?:isn't|isnt|is not) (?:working|cooling|fixed|resolved|complete)|doesn'?t (?:work|cool|run)|no (?:quedo|funciona|enfria|esta (?:arreglado|reparado|resuelto|listo|terminado|funcionando))|sigue (?:igual|fallando|sin (?:funcionar|enfriar)))\b/i;

function confirmsResult(text: string) {
  // Require a first-person confirmation or an explicit answer AND a result.
  // Anchoring both fragments keeps quoted, conditional and partial results out.
  const english = text.match(
    /^(?:yes[,.! ]+)?(?:(?:(?:i|we)(?:'ve| have)? )?(?:just )?(?:verified|confirmed|checked)|(?:i|we) (?:can )?confirm)[\s,.!:-]+(?:(?:that|and) )?/i,
  );
  const answer = english ? text.slice(english[0].length) : text.replace(/^yes[,.! ]+/i, "");
  if (
    answer !== text &&
    /^(?:(?:the )?(?:it|work|repair|job|issue|problem|a\/?c|unit|system)(?:'s| is| was| has been)? )?(?:completed?|done|fixed|resolved|finished|repaired|(?:working|cooling|running)(?: normally| fine| well| properly)?)(?: again)?(?: now)?[. !]*$/i.test(
      answer,
    )
  )
    return true;
  const spanish = text.match(
    /^(?:si[,.! ]+)?(?:ya )?(?:verifique|verificamos|verificado|confirme|confirmamos|confirmo|confirmado|revise)[\s,.!:-]+(?:que )?/i,
  );
  if (
    spanish &&
    /^(?:(?:el |la )?(?:trabajo|problema|aire|equipo|reparacion|unidad) )?(?:ya )?(?:(?:esta|quedo) )?(?:complet[oa]|terminad[oa]|arreglad[oa]|resuelt[oa]|reparad[oa]|list[oa]|(?:funciona|funcionando|enfria|enfriando)(?: bien| normalmente)?)(?: de nuevo)?[. !]*$/i.test(
      text.slice(spanish[0].length),
    )
  )
    return true;
  return false;
}

const jobPrefix = /^(?:(?:wo|work order|job)\s*#?\s*|#)\d+\b[.:,\s-]*/i;
const facilitiesPrefix = /^(?:(?:as|from) )?(?:the )?facilities(?: team)?\s*[:,–-]\s*/i;
const equipmentRoom =
  /\bthe (?:(?:front|main|back|north|south|east|west) )?(?:lobby|kitchen|office|hallway|auditorium|sanctuary|dining room|classroom|room [a-z]?\d{1,4}) (?=(?:a\/?c|unit|system)\b)/i;
const positiveClosing = /[.!]+ everything(?:'s| is) (?:working|running|cooling)(?: properly| normally| well| fine)?(?: again)?(?: now)?[.! ]*$/i;

function verificationSignal(body: string) {
  if (!body || body.length > 500) return null;
  const normalized = body
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
  const text = normalized.replace(jobPrefix, "");
  if (/[?¿“”"<>]|\b(?:if|whether|maybe|might|probably|said|says|reported)\b/i.test(text)) return null;
  if (unresolved.test(text)) return "unresolved";
  if (correction.test(text)) return null;
  if (confirmsResult(text)) return "verified";

  // Keep the entire answer anchored. Only remove a known role label, room
  // qualifier and positive closing, never an arbitrary second sentence.
  const unlabeled = text.replace(facilitiesPrefix, "");
  const answer = text === normalized ? unlabeled.replace(jobPrefix, "") : unlabeled;
  const result = answer.replace(equipmentRoom, "the ").replace(positiveClosing, ".");
  return result !== text && confirmsResult(result) ? "detailed" : null;
}

// This is only a language signal. A trusted sender, a matching request and a
// matching job are separate requirements. A contractor saying "fixed" is not
// independent verification, and neither is an unqualified "yes".
export function verificationIntent(body: string): "verified" | "unresolved" | null {
  const signal = verificationSignal(body);
  return signal === "detailed" ? "verified" : signal;
}

// Earlier versions skipped the Facilities lookup for these replies.
export function detailedConfirmation(body: string) {
  return verificationSignal(body) === "detailed";
}

function feeIncluded(text: string) {
  if (/[?¿]/.test(text)) return;
  const included =
    /\b(?:including|includes?|incluye) (?:the |la )?(?:\$[\d,.]+ )?(?:service call|trip fee|diagnostic fee|visita)\b|\b(?:service call|trip fee|diagnostic fee|visita) (?:is )?included\b/i;
  const excluded =
    /\b(?:excluding|excludes?|without|plus|mas) (?:the |la )?(?:\$[\d,.]+ )?(?:service call|trip fee|diagnostic fee|visita)\b|\b(?:service call|trip fee|diagnostic fee|visita) (?:is )?(?:extra|separate|not included)\b/i;
  if (excluded.test(text)) return false;
  if (included.test(text) && !/\b(?:no|not|doesn'?t)\b/i.test(text)) return true;
}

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
  const onSite =
    !text.includes("?") &&
    /(?:^|[.!] )(?:(?:i(?:'m| am)|we(?:'re| are)) (?:here|on[- ]?site)|(?:i|we)(?:'ve| have)? arrived|ya llegue)\b/i.test(text);
  const arriving =
    onSite ||
    (!!timing && /\beta(?: is| of)?[ :]+(?:today |tomorrow )?\d/i.test(text) && !text.includes("?")) ||
    /\b(?:on (?:my|our|the) way|(?:min(?:ute)?s?|hours?) (?:away|out)|en route|omw|headed (?:there|over)|arriv(?:ing|ed)|on[- ]?site|i'm here|en camino|voy para alla|ya llegue)\b/i.test(
      text,
    );
  const future =
    /\b(?:can|could|will|would|should|may|might|I'll|we'll|going to|needs? to|waiting to|if|when|once|cuando|voy a|va a) [^.!?]{0,50}\b(?:done|finished|fixed|repaired|completed?|resolved|working|cooling|terminad[oa]|reparad[oa]|arreglad[oa]|complet[oa])\b/i.test(
      text,
    );
  const completed =
    !future &&
    /\b(?:fixed|repaired|completed|finished|done|(?:repair|work|job|service) (?:is )?complete|issue (?:is )?resolved|(?:working|cooling) again|all set|ya quedo|termine|reparad[oa]|arreglad[oa]|trabajo (?:terminado|completado)|ya (?:funciona|esta funcionando))\b/i.test(
      text,
    );
  const timeOnly = !!timing && original.replace(/[.!]$/, "") === timing;
  const available =
    !future &&
    (/\b(?:available|can (?:be|come|make|do|stop|take|swing|go|get|send)|works for (?:us|me)|(?:will|'ll) be there|be there|puedo|podemos|disponible|llego|llegamos)\b/i.test(
      text,
    ) ||
      (!!timing && (/\b(?:eta|at|by|a las|there|tomorrow|manana)\b/i.test(text) || timeOnly)));
  const negated =
    unresolved.test(text) || /\b(?:not (?:on|late)|isn'?t|haven'?t|no (?:esta|he terminado))\b/i.test(text);
  const conflictingOffer =
    declined && /\b(?:but|pero|however)\b.*\b(?:can|available|puedo|podemos)\b/i.test(text);
  const options: ReplyKind[] = [];
  if (
    conflict ||
    negated ||
    correction.test(text) ||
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
    if (amounts.length && !completed && (!options.length || amounts.some((a) => a.label !== "service call")))
      options.push("estimate");
    if (!options.length) options.push("unclear");
  }
  const details = [
    conflict && "Multiple times or dates mentioned.",
    timing && "The text mentions " + timing + ".",
    timing && ambiguous.test(timing) && "Confirm AM or PM.",
    amounts.length &&
      "Reported pricing includes " + amounts.map((a) => a.label + " " + money(a.cents)).join(", ") + ".",
  ]
    .filter(Boolean)
    .join(" ");
  function result(kind: ReplyKind, source: ReplyInsight["source"]): ReplyInsight {
    const detail: ReplyInsight = {
      kind,
      timing,
      amounts,
      source,
      summary: [descriptions[kind], details].filter(Boolean).join(" "),
    };
    if (kind === "available" && timeOnly) detail.timeOnly = true;
    if (kind === "arriving" && onSite) detail.onSite = true;
    const included = kind === "estimate" ? feeIncluded(text) : undefined;
    if (included !== undefined) detail.serviceIncluded = included;
    return detail;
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
        {
          role: "user",
          content: JSON.stringify({ options, fees: [...new Set(amounts.map((a) => a.label))] }),
        },
      ],
    });
    const kind = response.parsed_output?.kind;
    if (response.stop_reason === "end_turn" && kind && options.includes(kind)) return result(kind, "ai");
  } catch {
    // Network, validation and provider failures retain the local interpretation.
  }
  return fallback;
}

function reviewCost({ amounts, serviceIncluded }: ReplyInsight, nte: number | null) {
  if (!amounts.length) return "";
  const fee = amounts.find((a) => a.label === "service call");
  const total = amounts.some((a) => a.label === "total");
  let review = "Verify the itemized total.";
  if (serviceIncluded === true) review = "The contractor says the service call is included.";
  else if (serviceIncluded === false) review = "The service call is separate. Review it before approving any cost.";
  else if (fee) review = total
    ? "Check whether the total includes the service call."
    : "Verify what the " + money(fee.cents) + " service call covers.";
  if (nte === null) return review + " No spending limit is set.";
  const limit = money(nte * 100);
  // When the fee and the total are both high, surface the total first.
  const over =
    amounts.find((a) => a.label === "total" && a.cents > nte * 100) ??
    amounts.find((a) => a.cents > nte * 100);
  if (over) {
    const amountOver = money(over.cents - nte * 100);
    return money(over.cents) + " is over this job's " + limit + " limit by " + amountOver + ". " + review;
  }
  return review + " No individual amount exceeds " + limit + ".";
}

type ReplyContext = {
  receivedAt: string;
  timeZone: string;
  now?: Date;
  trade?: string;
  // Restricted by the caller to the same job and exact contractor contact,
  // newest first. No other vendor's pricing should be available here.
  previous: readonly ReplyInsight[];
};

const dayOnly = new RegExp("^(" + day.source + ")(?: |$)", "i");
const oneClock = new RegExp("^" + clock.source + "$", "i");

// Compare wall clock times in the property's zone. Adding 24h to a timestamp
// can skip a date or repeat a date when daylight saving changes.
function proposedDay(label: string, time: string | null, ctx?: ReplyContext) {
  if (!ctx?.timeZone) return null;
  const offset = /^(day after tomorrow|pasado mañana)/i.test(label)
    ? 2
    : /^(tomorrow|mañana)/i.test(label)
      ? 1
      : /^(today|tonight|this |hoy|esta )/i.test(label)
        ? 0
        : null;
  if (offset === null) return null;
  try {
    const received = new Date(ctx.receivedAt);
    const now = ctx.now ?? new Date();
    const calendar = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.timeZone });
    const date = addDays(calendar.format(received), offset);
    const today = calendar.format(now);
    let passed = date < today;
    if (date === today && time && !ambiguous.test(time)) {
      const [h, m] = time
        .replace(/[^\d:]/g, "")
        .split(":")
        .map(Number);
      const hour = /p/i.test(time) ? (h % 12) + 12 : /a/i.test(time) ? h % 12 : h;
      const localClock = new Intl.DateTimeFormat("en-GB", {
        timeZone: ctx.timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(now);
      const [currentHour, minute] = localClock.split(":").map(Number);
      passed = hour * 60 + (m || 0) <= currentHour * 60 + minute;
    }
    const short = new Date(date).toLocaleDateString("en-US", {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
    });
    return { short, passed };
  } catch {
    return null;
  }
}

function visitQuestion(timing: string | null, context?: ReplyContext) {
  // Re-validate clocks and only generate dates from the local calendar. Never
  // interpolate an arbitrary message or a saved free-form label into a draft.
  const match = timing?.match(dayOnly);
  const rest = timing?.slice(match?.[0].length ?? 0);
  const time = rest && oneClock.test(rest) ? rest : null;
  const date = match && proposedDay(match[1], time, context);
  const generic = "What time could the contractor get in?";
  if (date?.passed)
    return {
      manager: "Did the contractor make it out? If not, when could they get in?",
      vendor: "That time has passed. Did you make it out, or do we need a new time?",
    };
  if (time && ambiguous.test(time))
    return {
      manager: generic,
      vendor:
        "You mentioned " +
        time +
        (date ? " on " + date.short : "") +
        ". Did you mean AM or PM?" +
        (match ? "" : " Which day works?"),
    };
  if (time && date) {
    const slot = date.short + " at " + time;
    return {
      manager: "The contractor offered " + slot + ". Would that work for you?",
      vendor: "Thanks! I'll check whether " + slot + " works.",
    };
  }
  if (time && !match) return { manager: generic, vendor: "Which day did you have in mind for " + time + "?" };
  if (date && !rest) return { manager: generic, vendor: "What arrival window works on " + date.short + "?" };
  if (match && rest)
    return {
      manager: generic,
      vendor: "Thanks! I'll check that window with the team.",
    };
  return { manager: generic, vendor: "What day and arrival window work for you?" };
}

// A single service-call amount previously quoted by this recipient can be
// referenced in a question. Never carry a charge past a correction or a repair.
function serviceFee(info: ReplyInsight, context?: ReplyContext) {
  if (!context) return null;
  for (const message of [info, ...context.previous]) {
    if (["unclear", "completed", "declined"].includes(message.kind)) break;
    const fees = message.amounts.filter((a) => a.label === "service call");
    if (fees.length > 1) break;
    if (fees.length === 1) {
      const cents = fees[0].cents;
      if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 999999) break;
      return money(cents).replace(/\.00$/, "");
    }
  }
  return null;
}

// Echo only a single unambiguous clock value. A relative delay is not a
// revised appointment. An elapsed ETA calls for a status check, not a booking.
function arrivalUpdate(info: ReplyInsight, context?: ReplyContext): [string, string, string] | null {
  if (info.onSite && info.kind === "arriving")
    return [
      "Technician on site",
      "The technician reports being on site. Please let us know if there are any access issues.",
      "Thanks for checking in. Please send your findings before starting any repairs.",
    ];
  const timing = info.timing;
  if (!timing) return null;
  const day = timing.match(dayOnly)?.[0];
  const time = timing.slice(day?.length ?? 0);
  if (!oneClock.test(time) || ambiguous.test(time)) return null;
  const date = proposedDay(day?.trim() ?? "today", time, context);
  if (day && !date) return null;
  const eta = day && date ? date.short + " at " + time : time;
  if (date?.passed)
    return [
      "Check arrival",
      "The technician gave an ETA of " + eta + ". Did they arrive?",
      "You gave an ETA of " + eta + ". Were you able to get on site?",
    ];
  return [
    "Arrival update",
    "The technician expects to arrive at " + time + (day && date ? " on " + date.short : "") +
      ". Please let us know if access will be an issue.",
    "Thanks for the update. We have your ETA as " + eta + ". Please let us know when you're on site.",
  ];
}

function estimateQuestion(info: ReplyInsight, fee: string | null) {
  const has = (label: string) => info.amounts.some((a) => a.label === label);
  const missing = ["parts", "labor"].filter((label) => !has(label));
  const charge = fee ? "the " + fee + " service call" : "the service call";
  if (missing.length === 2) {
    if (info.serviceIncluded === true) return "Could you break down the parts and labor for me?";
    if (info.serviceIncluded === false)
      return "Could you send a breakdown of parts and labor with the service call shown separately?";
    return "Could you break down parts and labor and confirm whether the total includes " + charge + "?";
  }
  const questions: string[] = [];
  if (missing.length) questions.push("What is the cost for " + missing[0] + "?");
  if (!has("total") && !has("estimate")) questions.push("What is the total for the repair?");
  if (info.serviceIncluded === undefined && (fee || has("service call")))
    questions.push("Does the total include " + charge + "?");
  return questions.join(" ") || "We'll review the charges and get back to you.";
}

export function replyAdvice(
  info: ReplyInsight,
  number: number,
  nte: number | null,
  context?: ReplyContext,
): Advice {
  const reference = "Work order #" + number + ". ";
  const visit = visitQuestion(info.timing, context);
  const fee = serviceFee(info, context);
  const charge = fee ? "the " + fee + " service call" : "the service call";
  const onlyFee = info.amounts.length === 1 && info.amounts[0].label === "service call";
  // A bare clock can answer the ETA question after a delay. An offer of a
  // different visit still needs to be handled as a proposal.
  const revisedTime = info.timeOnly && context?.previous[0]?.kind === "delayed";
  const arrival = info.kind === "arriving" || info.kind === "delayed" || revisedTime
    ? arrivalUpdate(info, context)
    : null;
  const messages: Record<ReplyKind, [string, string, string]> = {
    available: arrival ?? ["Check the proposed visit", visit.manager, visit.vendor],
    declined: [
      "Review alternatives",
      "The contractor may be unavailable. How is this affecting operations now?",
      "Thanks for letting me know. Is there another time that works, or should we find another contractor?",
    ],
    arriving: arrival ?? [
      "Verify arrival",
      "The contractor is on the way or on site. Have you seen them yet?",
      "Thanks for the update. Please let me know when you're on site.",
    ],
    delayed: arrival ?? [
      "Verify the delay",
      "The contractor is running late. How late can you let them in?",
      "Thanks for letting me know. When do you expect to arrive?",
    ],
    completed: [
      "Verify the repair",
      context?.trade?.toUpperCase() === "HVAC"
        ? "The technician reports the repair is complete. Can you confirm the AC is cooling normally now?"
        : "The technician reports the repair is complete. Can you confirm the issue is resolved?",
      "Thank you! Please send the service report, itemized invoice and any warranty details.",
    ],
    estimate: [
      "Review the estimate",
      info.amounts.some(a => a.label === "total" || a.label === "estimate")
        ? "The contractor sent an estimate for review. Is the issue still affecting operations?"
        : "We've heard back from the contractor. Is the issue still affecting operations?",
      onlyFee ? "Thanks! Does " + charge + " go toward the repair?" : "Thanks for the estimate. " + estimateQuestion(info, fee),
    ],
    unclear: [
      "Clarify the reply",
      "What's the current status? Has a contractor visited?",
      "Could you clarify what's been done and what's still needed?",
    ],
  };
  const [headline, manager, question] = messages[info.kind] ?? messages.unclear;
  const cost = reviewCost(info, nte);
  const pricing =
    cost && !["estimate", "completed", "declined", "unclear"].includes(info.kind)
      ? onlyFee
        ? " Does " + charge + " go toward the repair?"
        : " Does that total include the service call?"
      : "";
  const next = info.kind === "estimate" ? ""
    : arrival
      ? "The contractor reported an arrival update. The schedule is unchanged."
      : descriptions[info.kind];
  const hold = info.kind === "completed" ? "" : " This does not authorize a visit, work or charges.";
  return {
    facilities: {
      headline,
      reason: arrival ? next : descriptions[info.kind] ?? descriptions.unclear,
      message: reference + manager,
    },
    vendor: {
      headline: cost ? "Check pricing and scope" : headline,
      reason: [next, cost, "Review and approve any reply before sending."].filter(Boolean).join(" "),
      message: reference + question + pricing + hold,
    },
  };
}
