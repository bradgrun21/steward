import { keywords } from "./pricing";

// Plain matching for a new request: what trade it is, whether it sounds
// urgent, whether it belongs on a regular visit, and whether it was already
// reported. Used when no AI key is set up, and as the fallback when the AI
// can't be reached. Deliberately cautious: a miss costs nothing, a wrong guess
// costs someone's trust.

export type TriageTask = { id: string; title: string; trade: string | null; locationId: string | null };
export type TriageJob = { id: string; number: number; title: string; description: string | null; locationId: string | null; createdAt: Date };

export type TriageInput = {
  text: string;
  locationId: string | null;
  trades: string[];
  tasks: TriageTask[];
  openJobs: TriageJob[];
  now?: Date;
};

export type Triage = {
  trade: string | null;
  locationId: string | null;
  priority: "urgent" | "high" | null;
  priorityWhy: string | null;
  taskId: string | null;
  taskWhy: string | null;
  duplicateOfId: string | null;
  duplicateWhy: string | null;
};

const TRADE_WORDS: Record<string, RegExp> = {
  HVAC: /\b(a\/?c|air ?condition\w*|hvac|thermostat|heat(er|ing)?|furnace|vent|too (hot|cold|warm)|not cooling|no air|air filter)\b/gi,
  Plumbing: /\b(leak\w*|toilet|urinal|sink|faucet|drain\w*|clog\w*|pipe|water heater|flood\w*|sewage|sewer|backed up|running water|no water)\b/gi,
  Electrical: /\b(outlet|breaker|light(s)? (is |are )?(out|flicker\w*)|bulb|ballast|no power|power (is )?out|switch|spark\w*|wiring|exposed wire)\b/gi,
  Grounds: /\b(weed\w*|grass|mow\w*|tree|branch\w*|trim\w*|sprinkler\w*|irrigation|landscap\w*|leaves|mulch|parking lot|pot ?hole)\b/gi,
  Roofing: /\b(roof\w*|gutter\w*|downspout)\b/gi,
  "Fire & life safety": /\b(extinguisher|fire alarm|exit sign|smoke detector|sprinkler head|emergency light)\b/gi,
  Kitchen: /\b(fridge|refrigerator|freezer|oven|dishwasher|ice machine|walk-?in|fryer|hood)\b/gi,
  "Audio / video / lighting": /\b(projector|microphone|mic|speaker(s)?|sound board|tv|screen|hdmi|stage light\w*)\b/gi,
};

const URGENT =
  /\b(flood\w*|pouring|gushing|burst|smoke|smoking|spark\w*|on fire|gas smell|smell(s|ing)? (of |like )?gas|sewage|overflow\w*|exposed wire\w*|broken glass|(can'?t|won'?t|doesn'?t|will not) lock|no power|power (is )?out|water (is )?everywhere|someone (fell|slipped)|trip hazard)\b/i;

// small jobs a regular crew does on its next round
const ROUTINE = /\b(weed\w*|trim\w*|mow\w*|grass|leaves|mulch|edg(e|ing)|blow\w*|trash|litter|pressure wash\w*|ants?|bugs?|roach\w*|wasps?|pest\w*|dust\w*|cobweb\w*)\b/i;

export function tradeOf(text: string, trades: string[]): string | null {
  let best: string | null = null;
  let top = 0;
  for (const [trade, re] of Object.entries(TRADE_WORDS)) {
    if (!trades.includes(trade)) continue;
    const hits = text.match(re)?.length ?? 0;
    if (hits > top) {
      top = hits;
      best = trade;
    }
  }
  return best;
}

export function urgentWord(text: string): string | null {
  return text.match(URGENT)?.[0].toLowerCase() ?? null;
}

/** An open request from the last two weeks that reads like the same problem in the same place. */
export function likelyDuplicate(text: string, locationId: string | null, jobs: TriageJob[], now = new Date()): TriageJob | null {
  const mine = keywords(text);
  if (mine.size < 2) return null;
  let best: TriageJob | null = null;
  let top = 0;
  for (const j of jobs) {
    if (now.getTime() - j.createdAt.getTime() > 14 * 24 * 60 * 60 * 1000) continue;
    // two different known places are two different problems
    if (locationId && j.locationId && locationId !== j.locationId) continue;
    const theirs = keywords(`${j.title} ${j.description ?? ""}`);
    let shared = 0;
    for (const k of mine) if (theirs.has(k)) shared++;
    const share = shared / Math.min(mine.size, theirs.size || 1);
    if (shared >= 2 && share >= 0.6 && shared > top) {
      top = shared;
      best = j;
    }
  }
  return best;
}

export function ruleTriage(input: TriageInput): Triage {
  const { text, trades, tasks, openJobs } = input;
  const trade = tradeOf(text, trades);
  const word = urgentWord(text);
  const out: Triage = {
    trade,
    locationId: null,
    priority: word ? "urgent" : null,
    priorityWhy: word ? `The message mentions “${word}”.` : null,
    taskId: null,
    taskWhy: null,
    duplicateOfId: null,
    duplicateWhy: null,
  };
  const dup = likelyDuplicate(text, input.locationId, openJobs, input.now);
  if (dup) {
    out.duplicateOfId = dup.id;
    out.duplicateWhy = `Reads like #${dup.number} “${dup.title}”, which is still open.`;
  }
  if (!word && !dup && trade && ROUTINE.test(text)) {
    const fits = tasks.filter((t) => t.trade === trade);
    const task = fits.find((t) => t.locationId && t.locationId === input.locationId) ?? fits[0];
    if (task) {
      out.taskId = task.id;
      out.taskWhy = `A small ${trade.toLowerCase()} job that could wait for the next “${task.title}” visit.`;
    }
  }
  return out;
}
