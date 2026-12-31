import type { Lead, MarketFacts, Opportunity } from "./owner-model";
import type { RankResult } from "./owner-rank";

export type FitInput = Opportunity & Partial<Pick<Lead, "lookup" | "rank" | "findings" | "researched" | "blocked">>;

export interface WebFactor {
  label: string;
  points: number;
  max: number;
  reason: string;
  unknown: boolean;
}

const sitePoints = {
  "Confirmed no site": 25, "Broken website": 25, "Social only": 22, "Needs work": 17, "Booking only": 12,
  Website: 0, Unchecked: 0, "No site found": 0,
};

function website(l: FitInput, f: MarketFacts): WebFactor {
  const unknown = f.web === "Unchecked" || f.web === "No site found";
  const conflict = l.rank?.domain && ["Social only", "Booking only", "Confirmed no site"].includes(f.web);
  const reason = conflict ? "A business domain is on file. Check the website status."
    : unknown && l.rank?.domain ? "Domain on file, website quality unchecked"
    : f.web === "No site found" ? "No site found. Confirm before pitching."
    : f.web === "Website" ? "Existing website, no reported issue" : f.web;
  return { label: "Website quality and availability", points: conflict ? 0 : sitePoints[f.web],
    max: 25, reason, unknown: !!conflict || unknown };
}

// Score only positions the search actually ruled out. For example, missing
// from eight results is weaker evidence than missing from twelve.
function visibility(result: RankResult | undefined, scale: number[]) {
  const position = result?.status === "found" ? result.position : undefined;
  const depth = result?.status === "outside" ? result.depth : undefined;
  const ruledOut = position ? position - 1 : depth;
  if (ruledOut !== undefined && Number.isInteger(ruledOut) && ruledOut >= 0) {
    return { points: scale[Math.min(ruledOut, scale.length - 1)], unknown: false,
      reason: position ? "#" + position : "outside top " + depth };
  }
  const reason = result?.status === "no-local" ? "no local listings shown"
    : result?.status === "unverified" ? "unverified"
    : result?.status === "unavailable" ? "unavailable" : "pending";
  return { points: 0, unknown: true, reason };
}

function reputation(f: MarketFacts): WebFactor {
  const { rating, reviews } = f;
  const stars = rating === undefined ? 0 : rating >= 4.9 ? 7 : rating >= 4.7 ? 5 : rating >= 4.5 ? 3 : 0;
  const volume = reviews === undefined ? 0 : reviews >= 150 ? 8 : reviews >= 75 ? 6 : reviews >= 30 ? 4 : reviews >= 10 ? 2 : 0;
  const reason = [rating === undefined ? "Rating unknown" : rating.toFixed(1) + " stars (+" + stars + ")",
    reviews === undefined ? "Review count unknown" : reviews + " reviews (+" + volume + ")"].join(" · ");
  return { label: "Reputation and reviews", points: stars + volume, max: 15, reason,
    unknown: rating === undefined && reviews === undefined };
}

function gap(label: string, level: MarketFacts["capture"] = "Unknown", max: number): WebFactor {
  const points = level === "Confirmed gap" ? max : level === "Partial gap" ? Math.round(max / 2) : 0;
  return { label, points, max, reason: level === "Unknown" ? "Ask how they handle this" : level, unknown: level === "Unknown" };
}

function contact(l: FitInput, f: MarketFacts): WebFactor {
  // Respect corrections and do not combine one person's name with a different
  // person's direct line. General phone numbers do not imply direct access.
  const d = l.lookup?.result ?? l.decision;
  const matched = !l.researched && (!l.person || l.person === d?.person) ? d : undefined;
  const name = l.person?.trim() || matched?.person;
  const reachable = l.phone || l.email || matched?.office || matched?.officeEmail;
  const level = l.blocked ? "Unknown" : f.access && f.access !== "Automatic" ? f.access
    : matched?.person && (matched.direct || matched.email) ? "Direct access"
    : name && reachable ? "Named contact" : reachable ? "Office only" : "Unknown";
  const points = { "Direct access": 5, "Named contact": 3, "Office only": 1, Unknown: 0 }[level];
  return { label: "Decision-maker access", points, max: 5, reason: l.blocked ? "Do not contact" : level,
    unknown: level === "Unknown" };
}

export function webAssessment(l: FitInput, f: MarketFacts) {
  const site = website(l, f);
  const maps = visibility(l.rank?.maps, [0, 1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14, 15]);
  const local = visibility(l.rank?.local, [0, 1, 2, 5]);
  const organic = visibility(l.rank?.domain ? l.rank.organic : undefined, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const organicReason = l.rank?.domain ? organic.reason : "no verified domain";
  const webFactors: WebFactor[] = [
    site,
    { label: "Google Maps visibility", max: 15, ...maps },
    { label: "Google Search visibility", max: 15, points: local.points + organic.points,
      reason: "Local " + local.reason + " (" + local.points + "/5) · Organic " + organicReason + " (" + organic.points + "/10)",
      unknown: local.unknown && organic.unknown },
    reputation(f),
    gap("Missed calls and lead capture", f.capture, 15),
    gap("Online booking and automation", f.booking, 10),
    contact(l, f),
  ];
  return { webFactors, websiteGap: site.points > 0, weakOrganic: organic.points === 10,
    verifyWebsite: site.unknown && f.web !== "Unchecked" };
}
