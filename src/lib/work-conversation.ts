import type { MatchedReply } from "./contractor-replies";
import type { OpsOrder } from "./ops-data";
import { replyAdvice } from "./reply-insight";
import { dollars } from "./money";

type Activity = {
  at: string;
  note: string;
  copy?: { route: { id: string; role: "vendor" | "facilities"; vendorId: string | null } };
};

// Rebuild the conversation from durable evidence, not browser state. A visit
// proposal, an invoice, a staff verification and a closed order are different facts.
export function workConversation(job: OpsOrder, texts: MatchedReply[], history: Activity[]) {
  const { input } = job;
  const active = texts.filter(
    (m) =>
      (!job.dispatchedAt || m.at >= job.dispatchedAt) &&
      (!job.vendorId || !m.vendorId || m.vendorId === job.vendorId),
  );
  const last = active[0];
  const contractor = active.find((m) => m.vendorId);
  // Never quote a fee to a different contractor, an office instead of a tech,
  // or a phone that has been reassigned since the inquiry.
  const thread = contractor
    ? active.filter(
        (m) =>
          m.vendorId === contractor.vendorId &&
          m.techId === contractor.techId &&
          m.phone === contractor.phone,
      )
    : [];
  // Paperwork and acknowledgements after completion are not new repair cycles.
  // A later visit, conflicting status, or explicit failure needs fresh review.
  const evidence = active.filter(
    (m) =>
      m.verification ||
      m.insight.kind !== "unclear" ||
      !/^(?:(?:wo|work order|job)\s*#?\s*\d+[.: ]*)?(?:(?:invoice|receipt|report|warranty|paperwork)(?: (?:attached|sent|to follow))?|thanks|thank you)[.! ]*$/i.test(
        m.body.trim(),
      ),
  );
  const verification = evidence[0]?.verification ?? null;
  const report = evidence.find((m) => m.vendorId);
  const completion = report?.insight.kind === "completed";
  const reported = completion || input.vendorStatus === "completed";
  const unresolved = verification === "unresolved";
  const verified = verification === "verified";
  const fee = thread.flatMap((m) => m.insight.amounts).find((a) => a.label === "service call");
  const estimate = thread
    .flatMap((m) => m.insight.amounts)
    .find((a) => ["total", "estimate"].includes(a.label));
  const over = estimate && input.nte !== null ? estimate.cents - input.nte * 100 : 0;
  // Reviewing a text clears the badge, not the facts in the contractor's reply.
  // A later dispatch, reassignment or final vendor status supersedes visit/quote advice.
  const hasContext =
    !!last &&
    (last.unread ||
      !!verification ||
      !!completion ||
      !!last.recover ||
      (input.vendorStatus !== "completed" &&
        input.vendorStatus !== "declined" &&
        ["available", "arriving", "delayed", "estimate"].includes(last.insight.kind)));

  // A provider-accepted reply already addressed this update. A review, preview
  // or failed send did not. Keep the two roles independent on a shared phone.
  const update = completion && !verification ? report : last;
  const requested = (role: "vendor" | "facilities") =>
    hasContext &&
    history.some(
      (e) =>
        e.note === "Accepted by provider" &&
        e.at >= update.at &&
        e.copy?.route.role === role &&
        (role === "facilities" ||
          (completion && e.copy.route.vendorId === update.vendorId) ||
          e.copy.route.id === update.routeId),
    );
  const contacted = { facilities: requested("facilities"), vendor: requested("vendor") };
  const context = {
    receivedAt: last?.at ?? "",
    timeZone: job.timeZone,
    trade: /\b(?:a\/?c|cooling|air condition\w*)\b/i.test(input.title + " " + input.description)
      ? input.trade
      : undefined,
    previous: thread.slice(1).map((m) => m.insight),
  };
  const number = "Work order #" + input.number + ". ";
  const advice = !hasContext
    ? job.advice
    : verified
      ? {
          vendor: { headline: "Review for closure", reason: "Facilities verified completion.", message: "" },
          facilities: {
            headline: "Review for closure",
            reason: "No more verification is needed.",
            message: "",
          },
        }
      : unresolved
        ? {
            vendor: {
              headline: "Repair still needed",
              reason: "The site reported the issue is still open. Check callback or warranty terms.",
              message:
                number +
                "The site says the issue is still happening. Could you check whether a return visit is covered? Please wait for approval before visiting.",
            },
            facilities: {
              headline: "Check the remaining issue",
              reason: "The site reports the problem is still present.",
              message:
                number + "Thanks for checking. What is still happening, and how is it affecting the site?",
            },
          }
        : replyAdvice(last.insight, input.number, input.nte, context);
  // If the user chooses another channel/recipient, do not carry across the
  // original contractor's availability, pricing or prior conversation.
  const alternate = replyAdvice(
    { kind: "unclear", source: "rules", timing: null, amounts: [], summary: "" },
    input.number,
    input.nte,
  ).vendor.message;
  const closeout = !!(verified || unresolved || reported || last?.recover);
  return {
    advice,
    conversation: {
      hasContext,
      sourceId: hasContext ? last.id : null,
      verified,
      unresolved,
      reported,
      closeout,
      contacted,
      alternate,
      fee: fee ? dollars(fee.cents) : null,
      estimate: estimate ? dollars(estimate.cents) : null,
      variance: over > 0 ? dollars(over) + " over the " + dollars(input.nte! * 100) + " limit" : null,
      canReview: verified && reported,
    },
  };
}
