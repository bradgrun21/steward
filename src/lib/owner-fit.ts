import { finalStage, type Lead, type MarketFacts, type Opportunity } from "./owner-model";

export const angles = ["Facilities", "Website & leads", "Vendor"] as const;
export type Angle = (typeof angles)[number];
type Evidence = [number, string];
function tally(items: Evidence[]) {
  return {
    score: Math.min(100, items.reduce((n, [points]) => n + points, 0)),
    reasons: items.map(([points, label]) => (points ? "+" + points + " " : "") + label),
  };
}

// For older cards the requested service identifies the buyer's need. It does
// not establish that the buyer is a contractor or that their website is absent.
export function facts(l: Opportunity & { findings?: MarketFacts }): MarketFacts {
  if (l.findings) return l.findings;
  if (l.market) return l.market;
  const buyer = l.kind === "Vendor intake" || l.kind === "Bid" || l.kind === "Subcontract";
  const provider = !buyer && !l.segment && l.kind !== "Project" && /\b(hvac|electric(?:al)?|plumbing|handyman|appliance repair|landscaping|junk removal|roofing|pressure washing|irrigation|refrigeration|pest control)\b/i.test(l.name);
  const multi = /\b(portfolio|multiple (?:sites|locations|offices)|\d+ (?:properties|locations|communities|sites|stores))\b/i.test(l.name + " " + l.reason);
  const site = !!l.segment || ["Project", "Permit", "Subcontract", "Bid"].includes(l.kind)
    || /\b(restaurant|clinic|office|bakery|plaza|school|warehouse|hotel|gym|church|retail|storefront|apartments?)\b/i.test(l.name + " " + l.reason);
  return {
    site: multi ? "Multiple sites" : site ? "Single site" : "Unknown",
    web: /\bno (?:standalone |independent )?website (?:found|located|surfaced)\b/i.test(l.reason) ? "No site found"
      : /\b(?:facebook|instagram|social media) only\b/i.test(l.reason) ? "Social only"
      : /\b(?:outdated|broken) website\b/i.test(l.reason) ? "Needs work" : "Unchecked",
    trade: provider ? "Trade" : "Unknown",
  };
}

export function assess(l: Opportunity & { findings?: MarketFacts }) {
  const f = facts(l);
  const trade = f.trade === "Trade" || f.trade === "Commercial trade";
  const site = f.site === "Single site" || f.site === "Multiple sites";
  const category = [l.name, l.segment, l.service].join(" ");
  const equipment = /\b(kitchen|restaurants?|bakery|cafés?|coffee|fitness|gyms?|studios?|urgent care|hotel|dental|veterinary|food|refrigeration|bbq|laundry|yoga|cooling)\b/i.test(category);
  const recurring = /\b(recurring|weekly|monthly|maintenance|turns|turnovers|common.area|portfolio|facilities management|apartments?|property management|childcare|child care|preschool|education|retail center|clinic|venue|office)\b/i.test(category);
  const buying = ["Bid", "Subcontract", "Vendor intake"].includes(l.kind);
  const route: Evidence = [l.phone ? 8 : l.email ? 5 : 0, l.phone ? "Phone on file" : l.email ? "Email on file" : "Find a direct contact"];
  const facility: Evidence[] = [
    f.site === "Multiple sites" ? [44, "Multi-site coordination"] : site ? [27, "Physical location"] :
      f.site === "Mobile" ? [0, "Mobile operation"] : [5, "Confirm premises"],
    route,
  ];
  if (site || buying) {
    if (equipment) facility.push([19, "Equipment or uptime needs"]);
    if (recurring) facility.push([14, "Recurring service potential"]);
    if (l.segment && !trade) facility.push([7, l.segment + " operations"]);
  }
  if (buying) facility.push([30, l.kind === "Vendor intake" ? "They accept suppliers" : "Published sourcing opportunity"]);
  else if (l.kind === "Project") facility.push([20, "Project or handover"]);
  else if (l.kind === "Permit") facility.push([10, "Permit only, confirm occupancy"]);
  else if (site && !trade) facility.push([8, "Local site operator"]);
  if (!site && !buying && !trade && /cleaning|facilit|landscap|grounds|repairs/i.test(l.service))
    facility.push([22, "Possible facilities scope, confirm responsibility"]);

  // A directory with no website link is a reason to check, not proof of a gap.
  // Keep imported and inferred "No site found" records provisional until verified.
  const verifyWebsite = f.web === "No site found";
  const webPoints = { "No site found": 10, "Confirmed no site": 56, "Social only": 52, "Needs work": 42,
    "Booking only": 28, Website: 5, Unchecked: 0 };
  const webReason = verifyWebsite ? "No site found (unverified)" : f.web === "Unchecked" ? "Website not checked" : f.web;
  const digital: Evidence[] = [[webPoints[f.web], webReason], route];
  if (trade || (site && !buying)) digital.push([10, "Local service or storefront"]);
  const vendor: Evidence[] = trade
    ? [f.trade === "Commercial trade" ? [54, "Advertises commercial work"] : [43, "Trade identified, verify commercial work"], route]
    : [[0, buying ? "Buyer seeking vendors" : "No supplier evidence"]];
  if (trade && /hvac|air conditioning|electric|plumb|refrigeration|irrigation|handyman|fire protection/i.test(category))
    vendor.push([12, "Building systems or maintenance trade"]);
  else if (trade && /landscap|pressure wash|junk removal|cleaning|painting|fenc/i.test(category))
    vendor.push([8, "Property service trade"]);
  const reputation: Evidence[] = [];
  if (f.rating) reputation.push([f.rating >= 4.9 ? 12 : f.rating >= 4.7 ? 9 : f.rating >= 4.5 ? 5 : 0, f.rating.toFixed(1) + " stars"]);
  if (f.reviews) reputation.push([f.reviews >= 150 ? 14 : f.reviews >= 75 ? 11 : f.reviews >= 30 ? 8 : f.reviews >= 10 ? 4 : 0, f.reviews + " reviews"]);
  if (verifyWebsite || f.web === "Unchecked" || f.web === "Website") {
    digital.push([0, "Reviews add points only when a website need is identified"]);
  } else digital.push(...reputation);
  if (trade) vendor.push(...reputation);
  const scores = { Facilities: tally(facility), "Website & leads": tally(digital), Vendor: tally(vendor) };
  const best = angles.reduce((a, b) => scores[b].score > scores[a].score ? b : a);
  const angle = scores[best].score >= 40 ? best : "Research first";
  const question = angle === "Vendor" ? "Are you taking on commercial service calls in the Valley? Which cities do you cover?"
    : angle === "Website & leads" ? "Where should customers go online to request a quote or book with you?"
    : angle === "Research first" ? "Verify what they do, their location and the right decision maker."
    : buying ? "Who handles local service proposals, and what is the next step to qualify?"
    : "Who coordinates maintenance and follows up with contractors when something breaks?";
  return { scores, angle, question, verifyWebsite, bestScore: scores[best].score };
}

// An imported web pitch can be stale after a scoring change. Existing messages
// already under review remain untouched.
export function batchPitch(l: Lead) {
  return l.callBatch && !l.findings && facts(l).web !== "No site found" ? l.draft : "";
}

export function callStatus(l: Lead, today: string, restricted: boolean) {
  if (restricted || l.blocked) return "Do not contact";
  if (finalStage(l.stage)) return l.stage;
  if (l.review && l.review.state !== "Review") return "Check delivery";
  if (l.deadline && l.deadline < today && l.stage !== "Quoted") return "Deadline passed";
  if (!l.phone) return "Find a phone";
  if (l.next && l.next > today) return "Follow up " + l.next;
  if (!l.next && l.stage !== "New") return "Check progress";
  return "";
}
