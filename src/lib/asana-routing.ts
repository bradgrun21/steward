import type { AsanaRules, AsanaApproval } from "@/db/schema";
export const labels = {
  event: "Event",
  order: "Work order",
  inspection: "Inspection",
  maintenance: "Preventive maintenance",
  walkthrough: "Walkthrough",
};
export type Kind = AsanaApproval["kind"];
export function peopleRules(r: AsanaRules, actor: string) {
  return {
    assignees: r.assignees ?? (r.assignee ? [r.assignee] : []),
    collaborators: r.collaborators ?? (r.following ? [actor] : []),
  };
}
export function classify(title: string): Kind {
  if (/walk[ -]?through/i.test(title)) return "walkthrough";
  if (/inspection|fire marshal|back ?flow|certification/i.test(title)) return "inspection";
  if (
    /preventi(ve|tive)|pest control|filters? change|change .*filters?|dust .*duct|quarterly|annual service/i.test(
      title,
    )
  )
    return "maintenance";
  if (/\b(set[ -]?up|tear[ -]?down|rooted|event|chairs? for|unlock|coffee|wedding|baptism)\b/i.test(title))
    return "event";
  return "order";
}
export function destination(kind: Kind, id: string) {
  return (
    {
      event: "/events/",
      order: "/work-orders/",
      inspection: "/maintenance/",
      maintenance: "/maintenance/",
      walkthrough: "/walkthroughs/",
    }[kind] + id
  );
}
